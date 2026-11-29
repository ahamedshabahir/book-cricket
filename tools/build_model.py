"""Assemble the original meshes, material bakes and SOGs into a self-contained glTF."""

import json
import math
import struct

import numpy as np

from source_data import ROOT, geometry, splats

BAKES = ROOT / "source" / "materials"
SPLAT = "KHR_gaussian_splatting"
UNLIT = "KHR_materials_unlit"


def linear(rgb):
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def knife_footprint(positions):
    # Coordinates in metres on the desktop. The other drawing tools are separate
    # islands in the capture, including the stylus just behind the blade tip.
    x = positions[:, 0] - 0.086
    z = positions[:, 2] - 0.031
    along = 0.835 * x + 0.55 * z
    across = -0.55 * x + 0.835 * z
    return (
        (along > -0.009) & (along < 0.18)
        & (across > -0.016) & (across < 0.026)
        & (positions[:, 1] > -0.035) & (positions[:, 1] < 0.015)
    )


def tabletop_tools(positions):
    x, y, z = positions.T
    surface = (y > -0.024) & (y < 0.014)
    def box(x0, x1, z0, z1):
        return surface & (x >= x0) & (x <= x1) & (z >= z0) & (z <= z1)
    pencil = box(-0.253, -0.095, -0.031, 0.163)
    pencil &= np.abs(0.783 * (x + 0.174) + 0.622 * (z - 0.065)) < 0.014
    return {
        "pencil": pencil,
        "eraser": box(-0.142, -0.098, 0.055, 0.110),
        "pen": box(0.049, 0.126, -0.142, 0.013),
        "left_clip": box(-0.246, -0.219, -0.063, -0.016),
        "diagonal_clip": box(-0.188, -0.153, -0.060, -0.020),
        "lower_clip": box(-0.209, -0.166, -0.018, 0.009),
    }


def soften_tool_lighting(dc, sh, mask, exposure, specular):
    # Retain the scan's diffuse color and directional texture. Compress the
    # brightest reflectance values with a continuous shoulder and derivative.
    diffuse = (0.5 + 0.28209479 * dc[mask]) * exposure
    peak = np.maximum(0.001, diffuse.max(axis=1, keepdims=True))
    excess = np.maximum(0, peak - 0.68)
    shoulder = 0.68 + 0.255 * (1 - np.exp(-excess / 0.255))
    diffuse *= np.where(peak > 0.68, shoulder / peak, 1)
    dc[mask] = (diffuse - 0.5) / 0.28209479
    slope = np.maximum(0.34, np.exp(-excess / 0.255))
    sh[mask] *= (exposure * specular * slope)[:, None, :]


def workbench_capture(source):
    fields = splats(source)
    positions = fields[0]
    keep = ~knife_footprint(positions)
    tools = tabletop_tools(positions)
    keep &= ~(tools["eraser"] | tools["left_clip"] | tools["lower_clip"])
    # Shallow points in the reflection capture follow the same physical props.
    positions = positions.copy()
    for name, shift in [("pencil", (0.003, 0, -0.032)),
                        ("diagonal_clip", (0.030, 0, -0.044))]:
        positions[tools[name]] += shift
    fields = (positions, *fields[1:])
    if source == "props":
        dc, sh = fields[4:]
        # The pen retains the original diffuse and view-dependent highlights.
        for name, exposure, specular in [("pencil", 0.97, 0.92), ("diagonal_clip", 0.95, 0.87)]:
            soften_tool_lighting(dc, sh, tools[name], exposure, specular)
        return tuple(field[keep] for field in fields)

    # Fill the matte left in the reflection capture with an adjacent strip of
    # the same surfaces. The displacement follows the mat edge across the wood.
    displacement = np.array([0.06, 0, -0.00581], dtype=positions.dtype)
    donor = knife_footprint(positions + displacement) & keep
    return (
        np.concatenate([positions[keep], positions[donor] + displacement]),
        *(np.concatenate([field[keep], field[donor]]) for field in fields[1:]),
    )


class Model:
    def __init__(self):
        self.buffer = bytearray()
        self.doc = {
            k: []
            for k in [
                "accessors",
                "bufferViews",
                "nodes",
                "meshes",
                "materials",
                "images",
                "textures",
                "cameras",
                "scenes",
            ]
        }
        self.doc.update(
            asset={
                "version": "2.0",
                "generator": "Oryzo workbench scene assembly",
                "copyright": "Original scene and artwork by Lusion, https://oryzo.ai/",
            },
            extensionsUsed=[UNLIT, SPLAT],
            scene=0,
            samplers=[
                {"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}
            ],
        )
        self.texture_ids = {}

    def add(self, collection, item):
        items = self.doc[collection]
        items.append(item)
        return len(items) - 1

    def view(self, data, **fields):
        self.buffer.extend(b"\0" * (-len(self.buffer) % 4))
        view = self.add(
            "bufferViews",
            dict(buffer=0, byteOffset=len(self.buffer), byteLength=len(data), **fields),
        )
        self.buffer.extend(data)
        return view

    def attr(self, values, bounds=False, index=False, normalized=False):
        a = np.ascontiguousarray(values)
        components = {
            "f": 5126,
            "u": {1: 5121, 2: 5123, 4: 5125}.get(a.dtype.itemsize),
        }[a.dtype.kind]
        width = a.shape[1]
        fields = dict(target=34963 if index else 34962)
        # Vertex attribute elements start on 4-byte boundaries, including byte-sized opacity.
        if not index and a.strides[0] % 4:
            stride = (a.strides[0] + 3) & ~3
            padded = np.zeros((len(a), stride), dtype="u1")
            padded[:, : a.strides[0]] = a.view("u1").reshape(len(a), -1)
            raw = padded.tobytes()
            fields["byteStride"] = stride
        else:
            raw = a.tobytes()
        item = dict(
            bufferView=self.view(raw, **fields),
            componentType=components,
            count=len(a),
            type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}[width],
        )
        if normalized:
            item["normalized"] = True
        if bounds:
            item.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        return self.add("accessors", item)

    def material(self, name, image=None, transparent=False, **extras):
        pbr = {"metallicFactor": 0, "roughnessFactor": 1}
        if image:
            if image not in self.texture_ids:
                data = (BAKES / (image + ".jpg")).read_bytes()
                img = self.add(
                    "images",
                    dict(name=image, mimeType="image/jpeg", bufferView=self.view(data)),
                )
                self.texture_ids[image] = self.add(
                    "textures", dict(source=img, sampler=0)
                )
            pbr["baseColorTexture"] = {"index": self.texture_ids[image]}
        obj = dict(
            name=name, pbrMetallicRoughness=pbr, extensions={UNLIT: {}}, extras=extras
        )
        if transparent:
            obj.update(alphaMode="BLEND", doubleSided=True)
        return self.add("materials", obj)

    def primitive(self, data, uvs=None, colors=None, faces=None):
        if faces is None:
            selection = slice(None)
            faces = data["indices"]
        else:
            selection, faces = np.unique(faces.ravel(), return_inverse=True)
        pos = data["position"][selection].astype("<f4")
        normal = data["normal"][selection].astype("<f4")
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-8)
        attrs = {"POSITION": self.attr(pos, bounds=True), "NORMAL": self.attr(normal)}
        if uvs is None:
            uvs = data.get("uv")
        if uvs is not None:
            uv = uvs[selection].astype("<f4")
            uv[:, 1] = 1.0 - uv[:, 1]  # Source UVs use OpenGL's image origin.
            attrs["TEXCOORD_0"] = self.attr(uv)
        if colors is not None:
            attrs["COLOR_0"] = self.attr(colors[selection].astype("<f4"))
        return {
            "attributes": attrs,
            "indices": self.attr(faces.reshape(-1, 1).astype("<u2"), index=True),
        }

    def object(self, name, primitive, material, **transform):
        mesh = self.add(
            "meshes", dict(name=name, primitives=[dict(primitive, material=material)])
        )
        return self.add("nodes", dict(name=name, mesh=mesh, **transform))

    def cloud(self, source, name, material):
        pos, scale, rot, alpha, dc, sh = workbench_capture(source)
        rgba = np.column_stack(
            [np.rint(255 * linear(np.clip(0.5 + 0.2820947918 * dc, 0, 1))), alpha]
        ).astype("u1")
        attrs = {
            "POSITION": self.attr(pos, bounds=True),
            "COLOR_0": self.attr(rgba, normalized=True),
        }
        for semantic, values in [
            ("ROTATION", rot),
            ("SCALE", scale),
            ("OPACITY", alpha),
            ("SH_DEGREE_0_COEF_0", dc),
        ]:
            attrs[f"{SPLAT}:{semantic}"] = self.attr(
                values, normalized=semantic == "OPACITY"
            )
        for degree in range(1, 4):
            for coeff in range(2 * degree + 1):
                attrs[f"{SPLAT}:SH_DEGREE_{degree}_COEF_{coeff}"] = self.attr(
                    sh[:, degree**2 - 1 + coeff]
                )
        primitive = dict(
            attributes=attrs,
            mode=0,
            extensions={
                SPLAT: dict(
                    kernel="ellipse",
                    colorSpace="srgb_rec709_display",
                    projection="perspective",
                    sortingMethod="cameraDistance",
                )
            },
        )
        return self.object(
            name,
            primitive,
            material,
            extras={"source": f"/splats/{source}.sog", "layer": source},
        )

    def camera(self, name, position, quaternion, fov, key, focus):
        lens = self.add(
            "cameras",
            dict(
                name=name,
                type="perspective",
                perspective={"yfov": fov, "znear": 0.006, "zfar": 15.0},
            ),
        )
        rot = quaternion / np.linalg.norm(quaternion)
        return self.add(
            "nodes",
            dict(
                name=name,
                camera=lens,
                translation=position.tolist(),
                rotation=rot.tolist(),
                extras={"view": key, "focusDistance": focus},
            ),
        )

    def save(self):
        self.buffer.extend(b"\0" * (-len(self.buffer) % 4))
        self.doc["buffers"] = [{"byteLength": len(self.buffer)}]
        meta = json.dumps(self.doc, separators=(",", ":"), allow_nan=False).encode()
        meta += b" " * (-len(meta) % 4)
        destination = ROOT / "Oryzo Workbench.glb"
        with destination.open("wb") as f:
            f.write(
                struct.pack(
                    "<4sIIII",
                    b"glTF",
                    2,
                    28 + len(meta) + len(self.buffer),
                    len(meta),
                    0x4E4F534A,
                )
            )
            f.write(meta)
            f.write(struct.pack("<II", len(self.buffer), 0x004E4942))
            f.write(self.buffer)
        print(
            f"{destination.name} | {len(self.doc['meshes'])} meshes | {destination.stat().st_size:,} bytes"
        )


def vertex_bake(file, count, with_alpha=False):
    rgba = np.fromfile(BAKES / (file + ".rgba"), "u1").reshape(-1, 4)[:count] / 255.0
    rgb = linear(rgba[:, :3])
    return np.column_stack((rgb, rgba[:, 3])) if with_alpha else rgb


def build():
    g = Model()
    capture_material = g.material("Captured prop color")
    props = g.cloud("props", "Desk tools and pegboard accessories", capture_material)
    reflections = g.cloud(
        "table_reflection", "Tabletop reflection capture", capture_material
    )
    wall = g.object(
        "Back wall",
        g.primitive(geometry("table/WALL")),
        g.material("Painted wall", "table-wall"),
    )
    board = geometry("table/PINBOARD")
    board_mat = g.material("Pegboard with baked light", "table-board")
    left = g.object("Pegboard · left", g.primitive(board), board_mat)
    right = g.object(
        "Pegboard · right",
        g.primitive(board, uvs=board["uv"] + [0, 0.5]),
        board_mat,
        translation=[0.767429, 0, 0],
    )
    covers = geometry("table/TRAY_COVERS")
    tray = g.object(
        "Transparent tray fronts",
        g.primitive(
            covers, colors=vertex_bake("table-trays", len(covers["position"]), True)
        ),
        g.material("Tray front glaze", transparent=True),
        extras={"layer": "trays"},
    )
    base_nodes = [wall, left, right, props, tray]
    desk = geometry("table/DESK")
    faces = desk["indices"].reshape(-1, 3)
    face_type = desk["type"][faces[:, 0], 0].round().astype(int)
    typ = desk["type"][:, 0].round().astype(int)
    tint = np.where(typ % 2 == 0, 1.0, 0.05)
    tint *= np.where(
        typ == 3,
        np.maximum(0, desk["normal"][:, [0, 2]] @ np.array([1.0, 0.2]) / np.sqrt(1.04))
        * 0.9
        + 0.1,
        1.0,
    )
    colors = np.repeat(tint[:, None], 3, axis=1)
    wood = g.primitive(desk, colors=colors, faces=faces[face_type < 2])
    mat = g.primitive(desk, colors=colors, faces=faces[face_type >= 2])
    room_nodes = []
    for key in ["table", "coffee"]:
        wood_mat = g.material(f"Wood · {key}", f"{key}-desk", reflection=0.66)
        rubber_mat = g.material(f"Cutting mat · {key}", f"{key}-desk", reflection=0.43)
        room_nodes.append(
            [
                g.object("Wood workbench", wood, wood_mat),
                g.object("Green cutting mat", mat, rubber_mat),
            ]
        )
    cup_track = geometry("featuresAnimations/COFFEE_ANIM")
    cup_position = cup_track["position"][89].copy()
    cup_position[1] = desk["position"][typ == 2, 1].max()
    parts = []
    for name, source, image in [
        ("Paper cup", "CUP", "coffee-cup"),
        ("Printed paper sleeve", "LABEL", "coffee-label"),
    ]:
        parts.append(
            g.object(
                name,
                g.primitive(geometry("table/COFFEE/" + source)),
                g.material(name, image),
            )
        )
    lid = geometry("table/COFFEE/COVER")
    parts.append(
        g.object(
            "Takeaway lid",
            g.primitive(lid, colors=vertex_bake("coffee-lid", len(lid["position"]))),
            g.material("Black moulded lid"),
        )
    )
    cup = g.add(
        "nodes",
        dict(
            name="Takeaway coffee",
            children=parts,
            translation=cup_position.tolist(),
            rotation=cup_track["orient"][89].tolist(),
        ),
    )
    room_nodes[1].append(cup)
    track = geometry("featuresAnimations/CAMERA_ANIM")
    cameras = []
    for frame, key, name in [
        (269, "bench", "Workbench"),
        (239, "top", "Overhead"),
        (209, "angle", "Angled overhead"),
        (89, "coffee", "Coffee on the workbench"),
    ]:
        pos = track["position"][frame]
        fov = 2 * math.atan(10.35535 / float(track["focal"][frame, 0]))
        cameras.append(
            g.camera(
                name, pos, track["orient"][frame], fov, key, float(np.linalg.norm(pos))
            )
        )
    for index, (name, key) in enumerate(
        [("Workbench", "room"), ("Workbench with coffee", "coffee")]
    ):
        shared = base_nodes + cameras
        # Each scene owns its nodes. Mesh accessors, images, and cameras are shared.
        # This also works in importers which can parent an object to only one scene.
        if index:
            shared = [g.add("nodes", g.doc["nodes"][node].copy()) for node in shared]
        g.add(
            "scenes",
            dict(name=name, nodes=shared + room_nodes[index], extras={"stage": key}),
        )

    # The opening has its own camera-space desk and tool layers.
    hero_camera = geometry("hero_camera")
    hp = hero_camera["position"][0]
    hq = hero_camera["orient"][0]
    hy = 0.7471
    hero_fov = 2 * math.atan((1260 * 41.4 / 2240) / 100)
    half_h = (hp[1] - hy) * math.tan(hero_fov / 2)
    half_w = half_h * 16 / 9
    plane = {
        "position": np.array(
            [
                [-half_w, 0, -half_h],
                [half_w, 0, -half_h],
                [half_w, 0, half_h],
                [-half_w, 0, half_h],
            ]
        ),
        "normal": np.tile([0, 1, 0], (4, 1)),
        "uv": np.array([[0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]]),
        "indices": np.array([0, 2, 1, 0, 3, 2]),
    }
    plate = g.object(
        "Opening desk and tool layers",
        g.primitive(plane),
        g.material("Overhead opening plate", "opening-opening"),
        translation=[float(hp[0]), hy, float(hp[2])],
    )
    opening_camera = g.camera(
        "Opening camera", hp, hq, hero_fov, "opening", float(hp[1] - hy)
    )
    g.add(
        "scenes",
        dict(
            name="Opening composition",
            nodes=[plate, opening_camera],
            extras={"stage": "opening"},
        ),
    )
    g.add(
        "scenes",
        dict(
            name="Table reflection pass",
            nodes=[reflections],
            extras={"stage": "reflection"},
        ),
    )
    g.save()


if __name__ == "__main__":
    build()
