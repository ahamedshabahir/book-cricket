"""Add the playable paperback, left hand and its camera to the native workbench."""

import json
import math
import struct
import subprocess
import tempfile
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector


def import_book(path):
    # Blender's glTF importer reads Draco. Convert the embedded BasisU images to
    # PNG for Blender's image datablocks while preserving the rig and animation.
    raw = path.read_bytes()
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + size])
    binary = bytearray(raw[28 + size :])
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        for image in doc["images"]:
            if image["mimeType"] != "image/ktx2":
                continue
            view = doc["bufferViews"][image["bufferView"]]
            offset = view.get("byteOffset", 0)
            ktx = work / "texture.ktx2"
            png = work / "texture.png"
            ktx.write_bytes(binary[offset : offset + view["byteLength"]])
            subprocess.run(["ktx", "extract", "--transcode", "rgba8", ktx, png], check=True)
            data = png.read_bytes()
            binary.extend(bytes(-len(binary) % 4))
            image.update(mimeType="image/png", bufferView=len(doc["bufferViews"]))
            doc["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
            binary.extend(data)
        for tex in doc["textures"]:
            ext = tex.get("extensions", {}).pop("KHR_texture_basisu", None)
            if ext:
                tex["source"] = ext["source"]
                if not tex["extensions"]:
                    del tex["extensions"]
        for key in ["extensionsRequired", "extensionsUsed"]:
            doc[key] = [name for name in doc.get(key, []) if name != "KHR_texture_basisu"]
        binary.extend(bytes(-len(binary) % 4))
        doc["buffers"][0]["byteLength"] = len(binary)
        header = json.dumps(doc, separators=(",", ":")).encode()
        header += b" " * (-len(header) % 4)
        glb = work / "Book.glb"
        glb.write_bytes(struct.pack("<4sII", b"glTF", 2, 28 + len(header) + len(binary))
                        + struct.pack("<I4s", len(header), b"JSON") + header
                        + struct.pack("<I4s", len(binary), b"BIN\0") + binary)
        if bpy.ops.import_scene.gltf(filepath=str(glb)) != {"FINISHED"}:
            raise RuntimeError("Could not import the animated paperback.")
    return max(
        doc["accessors"][sampler["input"]]["max"][0]
        for animation in doc["animations"] for sampler in animation["samplers"]
    )


def add_score_note(collection, assets):
    width = 0.128
    height = width * 1031 / 1526
    mesh = bpy.data.meshes.new("Ruled score paper")
    uv = [(0, 0), (1, 0), (1, 1), (0, 1)]
    mesh.from_pydata([((u - 0.5) * width, (v - 0.5) * height, 0) for u, v in uv], [], [(0, 1, 2, 3)])
    layer = mesh.uv_layers.new()
    for loop in mesh.loops:
        layer.data[loop.index].uv = uv[loop.vertex_index]
    paper = bpy.data.objects.new(mesh.name, mesh)
    collection.objects.link(paper)
    paper.location = (-0.291, 0.108, -0.0033)
    paper.rotation_euler.z = math.radians(3)

    material = bpy.data.materials.new("Paper fibres and clip")
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    image = bpy.data.images.load(str(assets / "score-note.webp"))
    image.pack()
    texture = material.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    material.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    material.node_tree.links.new(texture.outputs["Alpha"], shader.inputs["Alpha"])
    material.node_tree.links.new(texture.outputs["Color"], shader.inputs["Emission Color"])
    shader.inputs["Emission Strength"].default_value = 0.32
    shader.inputs["Roughness"].default_value = 0.92
    mesh.materials.append(material)

    text = bpy.data.curves.new("Handwritten score", "FONT")
    text.body = "Score"
    text.font = bpy.data.fonts.load(str(assets / "caveat.ttf"))
    text.font.pack()
    text.size = 0.0165
    for character in text.body_format:
        character.use_underline = True
    title = bpy.data.objects.new(text.name, text)
    collection.objects.link(title)
    title.parent = paper
    title.location = (-0.35 * width, 0.17 * height, 0.0008)
    ink = bpy.data.materials.new("Blue-black ink")
    ink.use_nodes = True
    pigment = ink.node_tree.nodes.new("ShaderNodeEmission")
    pigment.inputs["Color"].default_value = (0.018, 0.041, 0.082, 1)
    ink.node_tree.links.new(pigment.outputs[0], ink.node_tree.nodes.get("Material Output").inputs[0])
    text.materials.append(ink)
    return paper


def add_book_scene(base, path):
    scene = base.copy()
    scene.name = "Book Cricket"
    bpy.context.window.scene = scene
    scene.timeline_markers.clear()
    scene.render.fps = 30
    scene.compositing_node_group = base.compositing_node_group.copy()
    for node in scene.compositing_node_group.nodes:
        if node.type == "R_LAYERS":
            node.scene = scene
    actors = bpy.data.collections.new("Paperback and left hand")
    scene.collection.children.link(actors)
    bpy.context.window.view_layer = scene.view_layers["Beauty"]
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[actors.name]
    scene.view_layers["Reflection"].layer_collection.children[actors.name].exclude = True
    note = add_score_note(actors, path.parent / "viewer" / "assets")
    duration = import_book(path)
    scene.frame_start, scene.frame_end = 0, math.ceil(duration * scene.render.fps)
    camera = bpy.data.cameras.new("Book cricket desk")
    camera.sensor_fit, camera.sensor_height = "VERTICAL", 24
    distance, yaw, tilt, roll = 0.64, 0.72, 0.44, 0.29
    camera.lens, camera.clip_start = 24 * distance / 0.252, 0.005
    obj = bpy.data.objects.new(camera.name, camera)
    actors.objects.link(obj)
    target = Vector((0.0041, -0.0147, 0))
    obj.location = target + distance * Vector((
        -math.sin(yaw) * math.sin(tilt),
        -math.cos(yaw) * math.sin(tilt),
        math.cos(tilt),
    ))
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = (target - obj.location).to_track_quat("-Z", "Y") @ Quaternion((0, 0, 1), roll)
    scene.camera = obj
    # Place the paper on the worktop at the top left of the camera frame.
    frame = camera.view_frame(scene=scene)
    frame_width = max(v.x for v in frame) - min(v.x for v in frame)
    frame_height = max(v.y for v in frame) - min(v.y for v in frame)
    ray = obj.rotation_quaternion @ Vector((-0.35 * frame_width, 0.34 * frame_height, frame[0].z))
    note.location = obj.location + ray * ((note.location.z - obj.location.z) / ray.z)
    note.scale *= 0.75
    for name, position, power, size, color in [
        ("Window light", (0.26, 0.17, 0.48), 2.3, 0.22, (1.0, 0.91, 0.80)),
        ("Desk fill", (-0.24, -0.16, 0.4), 1.38, 0.43, (0.91, 0.95, 1.0)),
    ]:
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.shape, light.size, light.color = power, "DISK", size, color
        lamp = bpy.data.objects.new(name, light)
        actors.objects.link(lamp)
        lamp.location = position
        lamp.rotation_euler = (Vector((-0.018, -0.002, 0)) - lamp.location).to_track_quat("-Z", "Y").to_euler()
    scene.frame_set(round(0.36 * scene.render.fps))
    return scene
