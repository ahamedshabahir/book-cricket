"""Read the two binary asset formats used by the Oryzo workbench."""

import io
import json
import struct
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "source" / "oryzo"
STORAGE = {
    "Float32Array": "<f4",
    "Uint32Array": "<u4",
    "Uint16Array": "<u2",
    "Int16Array": "<i2",
    "Uint8Array": "u1",
    "Int8Array": "i1",
}


def geometry(name):
    data = (SOURCE / "models" / (name + ".buf")).read_bytes()
    (size,) = struct.unpack_from("<I", data)
    header = json.loads(data[4 : 4 + size])
    offset = 4 + size
    attributes = {}
    for attr in header["attributes"]:
        name = attr["id"]
        count = header["indexCount" if name == "indices" else "vertexCount"]
        width = attr["componentSize"]
        dtype = np.dtype(STORAGE[attr["storageType"]])
        values = np.frombuffer(data, dtype, count * width, offset).reshape(count, width)
        offset += values.nbytes
        if attr["needsPack"]:
            components = attr["packedComponents"]
            bits = 8 * dtype.itemsize
            bias = 2 ** (bits - 1) if dtype.kind == "i" else 0
            values = (
                (values.astype("f8") + bias)
                / (2**bits - 1)
                * [c["delta"] for c in components]
                + [c["from"] for c in components]
            ).astype("<f4")
        attributes[name] = values
    if offset != len(data):
        raise ValueError(f"Unexpected bytes after {name}")
    return attributes


def splats(name):
    """Decode SOG v2 without changing the source's Y-up basis or SH ordering."""
    with zipfile.ZipFile(SOURCE / "splats" / (name + ".sog")) as archive:
        meta = json.loads(archive.read("meta.json"))
        count = meta["count"]

        def pixels(filename):
            with Image.open(io.BytesIO(archive.read(filename + ".webp"))) as image:
                return np.asarray(image.convert("RGBA"))

        def column(filename):
            return pixels(filename).reshape(-1, 4)[:count]

        def codebook(channel):
            return np.asarray(meta[channel]["codebook"], dtype="<f4")

        minimum = np.asarray(meta["means"]["mins"])
        span = np.asarray(meta["means"]["maxs"]) - minimum
        means16 = column("means_l")[:, :3] + 256 * column("means_u")[:, :3].astype("u2")
        log_means = minimum + span * means16 / 65535
        centers = (np.sign(log_means) * np.expm1(np.abs(log_means))).astype("<f4")
        scales = np.exp(codebook("scales")[column("scales")[:, :3]])

        packed = column("quats")
        mode = packed[:, 3].astype(int) - 252
        small = (packed[:, :3].astype("<f4") / 255 - 0.5) * np.sqrt(2.0)
        largest = np.sqrt(np.maximum(0.0, 1.0 - np.sum(small * small, axis=1)))
        quats = np.empty((count, 4), dtype="<f4")
        for axis in range(4):
            rows = mode == axis
            quats[rows] = np.insert(small[rows], axis, largest[rows], axis=1)
        quats = quats[:, [1, 2, 3, 0]]  # SOG uses WXYZ. glTF uses XYZW.
        quats /= np.linalg.norm(quats, axis=1, keepdims=True)
        dc = column("sh0")
        opacity = dc[:, 3:4].copy()
        base = codebook("sh0")[dc[:, :3]]
        label = column("shN_labels")[:, :2].astype("i4")
        label = label[:, 0] + 256 * label[:, 1]
        coeffs = (meta["shN"]["bands"] + 1) ** 2 - 1
        dictionary = pixels("shN_centroids")[:, :, :3].reshape(-1, coeffs, 3)
        harmonics = codebook("shN")[dictionary[label]]
    return centers, scales, quats, opacity, base, harmonics
