"""Native Geometry Nodes and Eevee material for the workbench Gaussian captures."""

import bpy
import numpy as np


class Graph:
    def __init__(self, tree):
        self.tree = tree

    def node(self, kind, label=None, **settings):
        node = self.tree.nodes.new(kind)
        if label:
            node.label = label
        for key, value in settings.items():
            setattr(node, key, value)
        return node

    def set(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def scalar(self, op, a, b=None):
        n = self.node("ShaderNodeMath", operation=op)
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        return n.outputs[0]

    def vector(self, op, a, b=None):
        n = self.node("ShaderNodeVectorMath", operation=op)
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs["Scale" if op == "SCALE" else 1], b)
        return n.outputs[
            "Value" if op in {"DOT_PRODUCT", "DISTANCE", "LENGTH"} else "Vector"
        ]

    def named(self, name, kind="FLOAT_VECTOR"):
        n = self.node("GeometryNodeInputNamedAttribute", name, data_type=kind)
        n.inputs["Name"].default_value = name
        return n.outputs["Attribute"]

    def store(self, geo, name, value, kind="FLOAT_VECTOR"):
        n = self.node(
            "GeometryNodeStoreNamedAttribute", name, data_type=kind, domain="POINT"
        )
        self.set(n.inputs["Geometry"], geo)
        n.inputs["Name"].default_value = name
        self.set(n.inputs["Value"], value)
        return n.outputs["Geometry"]

    def arrange(self):
        levels = {}

        def level(node):
            if node.name not in levels:
                levels[node.name] = 1 + max(
                    (
                        level(link.from_node)
                        for sock in node.inputs
                        for link in sock.links
                    ),
                    default=-1,
                )
            return levels[node.name]

        rows = {}
        for n in self.tree.nodes:
            column = level(n)
            n.location = (column * 215, -rows.get(column, 0))
            n.width = 180
            rows[column] = rows.get(column, 0) + max(
                150, 45 + 23 * sum(1 for s in n.inputs if s.enabled)
            )


def radiance_group():
    tree = bpy.data.node_groups.new(
        "Oryzo · spherical harmonics, degrees 0–3", "GeometryNodeTree"
    )
    tree.interface.new_socket(
        name="Viewing direction (source axes)",
        in_out="INPUT",
        socket_type="NodeSocketVector",
    )
    tree.interface.new_socket(
        name="Display RGB", in_out="OUTPUT", socket_type="NodeSocketVector"
    )
    g = Graph(tree)
    inp, out = g.node("NodeGroupInput"), g.node("NodeGroupOutput")
    xyz = g.node("ShaderNodeSeparateXYZ")
    g.set(xyz.inputs[0], inp.outputs[0])
    x, y, z = xyz.outputs
    mul = lambda a, b: g.scalar("MULTIPLY", a, b)
    sub = lambda a, b: g.scalar("SUBTRACT", a, b)
    xx, yy, zz = mul(x, x), mul(y, y), mul(z, z)
    xy, yz, xz = mul(x, y), mul(y, z), mul(x, z)
    xy_sum = g.scalar("ADD", xx, yy)
    weights = [
        (0.282094792, 1),
        (-0.488602512, y),
        (0.488602512, z),
        (-0.488602512, x),
        (1.092548431, xy),
        (-1.092548431, yz),
        (0.315391565, sub(mul(2, zz), xy_sum)),
        (-1.092548431, xz),
        (0.546274215, sub(xx, yy)),
        (-0.590043590, mul(y, sub(mul(3, xx), yy))),
        (2.890611443, mul(xy, z)),
        (-0.457045799, mul(y, sub(mul(4, zz), xy_sum))),
        (0.373176333, mul(z, sub(mul(2, zz), mul(3, xy_sum)))),
        (-0.457045799, mul(x, sub(mul(4, zz), xy_sum))),
        (1.445305721, mul(z, sub(xx, yy))),
        (-0.590043590, mul(x, sub(xx, mul(3, yy)))),
    ]
    terms = [(0.5, 0.5, 0.5)]
    for i, (factor, variable) in enumerate(weights):
        weight = factor if i == 0 else mul(factor, variable)
        terms.append(g.vector("SCALE", g.named(f"sh_{i:02d}"), weight))
    # A balanced reduction keeps the node graph easier to navigate.
    while len(terms) > 1:
        terms = [
            g.vector("ADD", terms[i], terms[i + 1]) if i + 1 < len(terms) else terms[i]
            for i in range(0, len(terms), 2)
        ]
    g.set(out.inputs[0], g.vector("MAXIMUM", terms[0], (0, 0, 0)))
    g.arrange()
    return tree


def gaussian_material():
    mat = bpy.data.materials.new("Gaussian radiance and ray opacity")
    mat.use_nodes = True
    mat.surface_render_method = "BLENDED"
    mat.use_transparency_overlap = True
    mat.use_backface_culling = True
    mat.use_transparent_shadow = False
    mat.node_tree.nodes.clear()
    g = Graph(mat.node_tree)

    def attr(name, output):
        return g.node("ShaderNodeAttribute", name, attribute_name=name).outputs[output]

    # Distance of the camera ray from the mean in a Gaussian's unit coordinate system.
    # The box is only a bounding volume. Its surface is fully transparent away from the kernel.
    center_offset = attr("kernel_coordinate", "Vector")
    geom = g.node("ShaderNodeNewGeometry")
    local_ray = g.node(
        "ShaderNodeVectorTransform",
        "Ray in capture coordinates",
        vector_type="VECTOR",
        convert_from="WORLD",
        convert_to="OBJECT",
    )
    g.set(local_ray.inputs[0], geom.outputs["Incoming"])
    direction = g.node("ShaderNodeCombineXYZ")
    for i, axis in enumerate("xyz"):
        g.set(
            direction.inputs[i],
            g.vector(
                "DOT_PRODUCT",
                local_ray.outputs[0],
                attr("inverse_axis_" + axis, "Vector"),
            ),
        )
    direction = g.vector("NORMALIZE", direction.outputs[0])
    along = g.vector("DOT_PRODUCT", center_offset, direction)
    perp = g.vector("SUBTRACT", center_offset, g.vector("SCALE", direction, along))
    weight = g.scalar(
        "EXPONENT", g.scalar("MULTIPLY", -0.5, g.vector("DOT_PRODUCT", perp, perp))
    )
    opacity = g.scalar("MULTIPLY", weight, attr("capture_opacity", "Fac"))
    opacity = g.scalar(
        "MULTIPLY", opacity, g.scalar("SUBTRACT", 1.0, geom.outputs["Backfacing"])
    )
    rgb = attr("view_radiance", "Vector")
    # Gaussian SH uses display-space RGB. Eevee surface emission is scene-linear.
    # Use the sRGB transfer curve, per channel, before compositing with the textured meshes.
    separated = g.node("ShaderNodeSeparateXYZ")
    g.set(separated.inputs[0], rgb)
    joined = g.node("ShaderNodeCombineXYZ")
    for k, channel in enumerate(separated.outputs):
        linear_start = g.scalar("DIVIDE", channel, 12.92)
        high = g.scalar(
            "POWER", g.scalar("DIVIDE", g.scalar("ADD", channel, 0.055), 1.055), 2.4
        )
        use_high = g.scalar("GREATER_THAN", channel, 0.04045)
        g.set(
            joined.inputs[k],
            g.scalar(
                "ADD",
                linear_start,
                g.scalar(
                    "MULTIPLY", use_high, g.scalar("SUBTRACT", high, linear_start)
                ),
            ),
        )
    emission = g.node("ShaderNodeEmission")
    g.set(emission.inputs[0], joined.outputs[0])
    mix = g.node("ShaderNodeMixShader")
    g.set(mix.inputs[0], opacity)
    g.set(mix.inputs[1], g.node("ShaderNodeBsdfTransparent").outputs[0])
    g.set(mix.inputs[2], emission.outputs[0])
    g.set(g.node("ShaderNodeOutputMaterial").inputs["Surface"], mix.outputs[0])
    g.arrange()
    return mat


def splat_group(sh_group, material, reflection):
    tree = bpy.data.node_groups.new(
        "Oryzo · " + ("reflection capture" if reflection else "prop capture"),
        "GeometryNodeTree",
    )
    for mode in ("INPUT", "OUTPUT"):
        tree.interface.new_socket(
            name="Geometry", in_out=mode, socket_type="NodeSocketGeometry"
        )
    g = Graph(tree)
    inp = g.node("NodeGroupInput")
    out = g.node("NodeGroupOutput")
    active = g.node("GeometryNodeInputActiveCamera")
    info = g.node("GeometryNodeObjectInfo", transform_space="RELATIVE")
    g.set(info.inputs["Object"], active.outputs[0])
    position = g.node("GeometryNodeInputPosition").outputs[0]
    ray = g.vector(
        "NORMALIZE", g.vector("SUBTRACT", position, info.outputs["Location"])
    )
    axes = g.node("ShaderNodeSeparateXYZ")
    g.set(axes.inputs[0], ray)
    source = g.node("ShaderNodeCombineXYZ", "Blender Z-up to source Y-up")
    g.set(source.inputs[0], axes.outputs["X"])
    g.set(source.inputs[1], axes.outputs["Z"])
    g.set(source.inputs[2], g.scalar("MULTIPLY", -1, axes.outputs["Y"]))
    light = g.node("GeometryNodeGroup", node_tree=sh_group)
    g.set(light.inputs[0], source.outputs[0])
    rgb = light.outputs[0]
    alpha = g.named("source_opacity", "FLOAT")
    if reflection:
        rgb = g.vector(
            "SCALE",
            rgb,
            g.scalar(
                "MULTIPLY",
                0.5,
                g.scalar("ADD", 0.75, g.scalar("MULTIPLY", 0.25, alpha)),
            ),
        )
        alpha = g.scalar("MULTIPLY", 0.5, alpha)
    points = g.store(inp.outputs[0], "view_radiance", rgb)
    points = g.store(points, "capture_opacity", alpha, "FLOAT")
    # Coefficients stay on the editable source points. Drop them from the evaluated display geometry.
    strip = g.node(
        "GeometryNodeRemoveAttribute", "Spherical harmonics already evaluated"
    )
    strip.inputs["Pattern Mode"].default_value = "Wildcard"
    strip.inputs["Name"].default_value = "sh_*"
    g.set(strip.inputs["Geometry"], points)
    sort = g.node(
        "GeometryNodeSortElements", "Back-to-front camera order", domain="POINT"
    )
    g.set(sort.inputs["Geometry"], strip.outputs[0])
    axis = g.node("FunctionNodeRotateVector")
    axis.inputs["Vector"].default_value = (0, 0, 1)
    g.set(axis.inputs["Rotation"], info.outputs["Rotation"])
    g.set(
        sort.inputs["Sort Weight"], g.vector("DOT_PRODUCT", position, axis.outputs[0])
    )
    cube = g.node("GeometryNodeMeshCube", "Three standard deviations")
    cube.inputs["Size"].default_value = (6, 6, 6)
    bounds = g.store(cube.outputs["Mesh"], "kernel_coordinate", position)
    shader = g.node("GeometryNodeSetMaterial")
    g.set(shader.inputs["Geometry"], bounds)
    shader.inputs["Material"].default_value = material
    inst = g.node("GeometryNodeInstanceOnPoints", "Oriented Gaussian bounds")
    g.set(inst.inputs["Points"], sort.outputs[0])
    g.set(inst.inputs["Instance"], shader.outputs[0])
    g.set(inst.inputs["Rotation"], g.named("orientation", "QUATERNION"))
    g.set(inst.inputs["Scale"], g.named("radii"))
    realize = g.node("GeometryNodeRealizeInstances")
    g.set(realize.inputs["Geometry"], inst.outputs[0])
    g.set(out.inputs[0], realize.outputs[0])
    g.arrange()
    return tree


def cloud_data(name, attributes, material, modifier):
    pos = attributes["POSITION"]
    count = len(pos)
    to_blender = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], dtype="f4")
    mesh = bpy.data.meshes.new(name + " · source points")
    mesh.vertices.add(count)
    mesh.vertices.foreach_set("co", np.ascontiguousarray(pos @ to_blender.T).ravel())

    def field(label, kind, data, prop):
        attr = mesh.attributes.new(label, kind, "POINT")
        attr.data.foreach_set(prop, np.ascontiguousarray(data, dtype="f4").ravel())

    prefix = "KHR_gaussian_splatting:"
    scales = attributes[prefix + "SCALE"]
    q = attributes[prefix + "ROTATION"]
    x, y, z, w = q.T
    # Convert WXYZ orientation to Blender world axes without changing the local principal-axis scales.
    s = np.float32(np.sqrt(0.5))
    native_q = np.stack((s * (w - x), s * (x + w), s * (y - z), s * (z + y)), axis=1)
    field("orientation", "QUATERNION", native_q, "value")
    field("radii", "FLOAT_VECTOR", scales, "vector")
    field("source_opacity", "FLOAT", attributes[prefix + "OPACITY"], "value")
    basis = [
        np.stack(
            [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)], axis=1
        ),
        np.stack(
            [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)], axis=1
        ),
        np.stack(
            [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)], axis=1
        ),
    ]
    for i, axis in enumerate("xyz"):
        field(
            "inverse_axis_" + axis,
            "FLOAT_VECTOR",
            (basis[i] @ to_blender.T) / np.maximum(scales[:, i : i + 1], 1e-9),
            "vector",
        )
    for degree in range(4):
        for m in range(2 * degree + 1):
            field(
                f"sh_{degree * degree + m:02d}",
                "FLOAT_VECTOR",
                attributes[f"{prefix}SH_DEGREE_{degree}_COEF_{m}"],
                "vector",
            )
    mesh.materials.append(material)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.modifiers.new("Gaussian display", "NODES").node_group = modifier
    obj["Source point count"] = count
    return obj
