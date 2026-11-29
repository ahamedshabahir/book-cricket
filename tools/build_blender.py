"""Run with Blender 5.2+ in background mode. No add-ons are required."""

import json
import math
import struct
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from blender_book import add_book_scene
from blender_splats import (
    Graph,
    cloud_data,
    gaussian_material,
    radiance_group,
    splat_group,
)

file = (ROOT / "Oryzo Workbench.glb").read_bytes()
(size,) = struct.unpack_from("<I", file, 12)
doc = json.loads(file[20 : 20 + size])
binary = memoryview(file)[28 + size :]
coordinate_change = Quaternion((1, 0, 0), math.pi / 2)


def accessor(index):
    a = doc["accessors"][index]
    v = doc["bufferViews"][a["bufferView"]]
    width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    dtype = np.dtype(
        {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
    )
    stride = v.get("byteStride", dtype.itemsize * width)
    arr = np.ndarray(
        (a["count"], width),
        dtype,
        buffer=binary,
        offset=v.get("byteOffset", 0) + a.get("byteOffset", 0),
        strides=(stride, dtype.itemsize),
    )
    return arr.astype("f4") / np.iinfo(dtype).max if a.get("normalized") else arr


def coordinates(vectors):
    result = vectors[:, [0, 2, 1]].copy()
    result[:, 1] *= -1
    return np.ascontiguousarray(result, dtype="f4")


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    images = {}
    materials = {}
    meshes = {}
    cameras = {}
    clouds = {}
    sh = radiance_group()
    cloud_mat = gaussian_material()
    cloud_groups = {r: splat_group(sh, cloud_mat, r) for r in [False, True]}

    def material(index, vertex_color):
        key = (index, vertex_color)
        if key in materials:
            return materials[key]
        src = doc["materials"][index]
        mat = bpy.data.materials.new(src["name"])
        materials[key] = mat
        mat.use_nodes = True
        mat.node_tree.nodes.clear()
        g = Graph(mat.node_tree)
        rgb = (1.0, 1.0, 1.0, 1.0)
        alpha = None
        texture = src["pbrMetallicRoughness"].get("baseColorTexture")
        if texture:
            image_index = doc["textures"][texture["index"]]["source"]
            name = doc["images"][image_index]["name"]
            if name not in images:
                image = bpy.data.images.load(
                    str(ROOT / "source" / "materials" / (name + ".jpg")),
                    check_existing=True,
                )
                image.name = name
                image.pack()
                images[name] = image
            tex = g.node("ShaderNodeTexImage", name)
            tex.image = images[name]
            tex.extension = "EXTEND"
            rgb = tex.outputs["Color"]
        if vertex_color:
            color = g.node("ShaderNodeVertexColor", layer_name="Source color")
            rgb = (
                g.vector("MULTIPLY", rgb, color.outputs["Color"])
                if texture
                else color.outputs["Color"]
            )
            alpha = color.outputs["Alpha"]
        emission = g.node("ShaderNodeEmission", "Baked studio light")
        g.set(emission.inputs[0], rgb)
        surface = emission.outputs[0]
        if src.get("alphaMode") == "BLEND":
            mat.surface_render_method = "BLENDED"
            mat.use_transparency_overlap = True
            mix = g.node("ShaderNodeMixShader")
            g.set(mix.inputs[0], alpha)
            g.set(mix.inputs[1], g.node("ShaderNodeBsdfTransparent").outputs[0])
            g.set(mix.inputs[2], surface)
            surface = mix.outputs[0]
        g.set(g.node("ShaderNodeOutputMaterial").inputs["Surface"], surface)
        amount = src.get("extras", {}).get("reflection")
        if amount:
            aov = g.node("ShaderNodeOutputAOV", aov_name="Desk reflectance")
            aov.inputs["Value"].default_value = amount
        g.arrange()
        return mat

    def mesh_object(n):
        mi = n["mesh"]
        prim = doc["meshes"][mi]["primitives"][0]
        if prim.get("mode") == 0:
            if mi not in clouds:
                attrs = {k: accessor(i) for k, i in prim["attributes"].items()}
                reflection = n.get("extras", {}).get("layer") == "table_reflection"
                clouds[mi] = cloud_data(
                    n["name"], attrs, cloud_mat, cloud_groups[reflection]
                )
                clouds[mi]["Original asset"] = n.get("extras", {}).get("source", "")
            return clouds[mi]
        if mi not in meshes:
            attrs = {k: accessor(i) for k, i in prim["attributes"].items()}
            indices = accessor(prim["indices"]).reshape(-1, 3)
            pos = coordinates(attrs["POSITION"])
            mesh = bpy.data.meshes.new(n["name"])
            meshes[mi] = mesh
            mesh.from_pydata(pos.tolist(), [], indices.tolist())
            mesh.update()
            if "TEXCOORD_0" in attrs:
                uv = attrs["TEXCOORD_0"].copy()
                uv[:, 1] = 1 - uv[:, 1]
                tex = mesh.uv_layers.new(name="Source UV")
                tex.uv.foreach_set(
                    "vector", np.ascontiguousarray(uv[indices.ravel()]).ravel()
                )
            if "COLOR_0" in attrs:
                colors = attrs["COLOR_0"]
                rgba = np.ones((len(colors), 4), "f4")
                rgba[:, : colors.shape[1]] = colors
                a = mesh.color_attributes.new("Source color", "FLOAT_COLOR", "POINT")
                a.data.foreach_set("color", rgba.ravel())
                mesh.color_attributes.active_color = a
            mesh.polygons.foreach_set(
                "use_smooth", np.ones(len(mesh.polygons), dtype="?")
            )
            mesh.normals_split_custom_set_from_vertices(
                coordinates(attrs["NORMAL"]).tolist()
            )
            mesh.materials.append(material(prim["material"], "COLOR_0" in attrs))
        return bpy.data.objects.new(n["name"], meshes[mi])

    def scene_object(index, coll, parent=None):
        n = doc["nodes"][index]
        if "mesh" in n:
            obj = mesh_object(n)
        elif "camera" in n:
            ci = n["camera"]
            lens = doc["cameras"][ci]["perspective"]
            if ci not in cameras:
                cam = bpy.data.cameras.new(n["name"])
                cam.type = "PERSP"
                cam.sensor_fit = "VERTICAL"
                cam.sensor_height = 24
                cam.lens = 12 / math.tan(lens["yfov"] / 2)
                cam.clip_start = lens["znear"]
                cam.clip_end = lens["zfar"]
                cam.display_size = 0.045
                cameras[ci] = cam
            obj = bpy.data.objects.new(n["name"], cameras[ci])
            obj["View"] = n["extras"]["view"]
        else:
            obj = bpy.data.objects.new(n["name"], None)
            obj.empty_display_size = 0.03
        if coll.objects.get(obj.name) is None:
            coll.objects.link(obj)
        if parent:
            obj.parent = parent
        if "translation" in n:
            obj.location = coordinate_change @ Vector(n["translation"])
        q = n.get("rotation", [0, 0, 0, 1])
        rotation = Quaternion((q[3], q[0], q[1], q[2]))
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = (
            coordinate_change @ rotation
            if "camera" in n
            else coordinate_change @ rotation @ coordinate_change.inverted()
        )
        for child in n.get("children", []):
            scene_object(child, coll, obj)
        return obj

    def collection(scene, name):
        c = bpy.data.collections.new(name)
        scene.collection.children.link(c)
        return c

    def compositor(scene, main, reflections):
        tree = bpy.data.node_groups.new(
            "Table reflections · " + scene.name, "CompositorNodeTree"
        )
        tree.interface.new_socket(
            name="Image", in_out="OUTPUT", socket_type="NodeSocketColor"
        )
        scene.compositing_node_group = tree
        g = Graph(tree)
        beauty = g.node("CompositorNodeRLayers", "Workbench")
        beauty.scene = scene
        beauty.layer = main.name
        reflected = g.node("CompositorNodeRLayers", "Reflection capture")
        reflected.scene = scene
        reflected.layer = reflections.name
        mix = g.node(
            "ShaderNodeMix",
            "Add reflections on the desk",
            data_type="RGBA",
            blend_type="ADD",
        )
        mix.clamp_factor = True
        mask = beauty.outputs.get("Desk reflectance")
        g.set(mix.inputs[0], mask if mask is not None else 0.0)
        g.set(mix.inputs[6], beauty.outputs["Image"])
        g.set(mix.inputs[7], reflected.outputs["Image"])
        g.set(g.node("NodeGroupOutput").inputs[0], mix.outputs[2])
        g.arrange()

    created = []
    world = bpy.data.worlds.new("Studio background")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0, 0, 0, 1)
    for i, spec in enumerate(doc["scenes"][:3]):
        scene = bpy.context.scene if i == 0 else bpy.data.scenes.new(spec["name"])
        scene.name = spec["name"]
        created.append(scene)
        bpy.context.window.scene = scene
        scene.render.engine = "BLENDER_EEVEE"
        scene.world = world
        scene.render.resolution_x = 1600
        scene.render.resolution_y = 900
        scene.render.resolution_percentage = 100
        scene.eevee.taa_render_samples = 24
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
        scene.view_settings.exposure = 0
        scene.view_settings.gamma = 1
        scene.unit_settings.system = "METRIC"
        scene.render.film_transparent = False
        base = collection(scene, "Set · " + spec["name"])
        cameras_coll = collection(scene, "Cameras · " + spec["name"])
        view_cameras = {}
        for idx in spec["nodes"]:
            n = doc["nodes"][idx]
            obj = scene_object(idx, cameras_coll if "camera" in n else base)
            if "camera" in n:
                view_cameras[obj["View"]] = obj
        key = ["bench", "coffee", "opening"][i]
        scene.camera = view_cameras[key]
        main = scene.view_layers[0]
        main.name = "Beauty"
        if i < 2:
            reflect_coll = collection(scene, "Tabletop reflection · " + spec["name"])
            scene_object(doc["scenes"][3]["nodes"][0], reflect_coll)
            main.layer_collection.children[reflect_coll.name].exclude = True
            aov = main.aovs.add()
            aov.name = "Desk reflectance"
            aov.type = "VALUE"
            other = scene.view_layers.new("Reflection")
            other.layer_collection.children[base.name].exclude = True
            compositor(scene, main, other)
        if i == 0:
            for f, k in enumerate(["bench", "top", "angle"], 1):
                marker = scene.timeline_markers.new(view_cameras[k].name, frame=f)
                marker.camera = view_cameras[k]
            scene.frame_start = 1
            scene.frame_end = 3
            scene.frame_set(1)
        scene["Source"] = "https://oryzo.ai/ · Lusion"
        scene["Set notes"] = (
            "The desk tools and wall accessories are editable Gaussian points. Their Geometry Nodes modifier renders their original scale, rotation, opacity and view-dependent color."
        )
    book_scene = add_book_scene(created[0], ROOT / "Book and hand.glb")
    bpy.context.window.scene = book_scene
    # Open on the actual material-lit set, through the saved workbench camera.
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.overlay.show_overlays = False
                space.shading.type = "MATERIAL"
                space.shading.use_scene_world = True
                space.shading.use_scene_lights = True
                space.clip_start = 0.002
                space.clip_end = 30
                space.region_3d.view_distance = 0.7
                space.region_3d.view_location = (0, 0, 0.06)
                space.region_3d.view_rotation = book_scene.camera.rotation_quaternion
                space.region_3d.view_perspective = "CAMERA"
                space.region_3d.view_camera_zoom = 8
    bpy.ops.wm.save_as_mainfile(
        filepath=str(ROOT / "Oryzo Workbench.blend"), compress=True
    )


build()
