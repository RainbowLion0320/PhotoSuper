"""Check exported RAW smart objects with psd-tools and an independent LibRaw decoder."""
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import xml.etree.ElementTree as ET
import zlib

import numpy as np
import rawpy
from psd_tools import PSDImage


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect_original(packet, expected, label):
    assert packet[:16] == b"PsRW\x00PhotoSuper\x00" and struct.unpack_from(">I", packet, 16)[0] == 1
    chunks, cursor = [], 48
    for n in range(3):
        size, crc = struct.unpack_from(">II", packet, 20 + 8 * n)
        data = packet[cursor:cursor + size]
        assert size == len(data) and zlib.crc32(data) == crc
        cursor += size
        chunks.append(data)
    assert cursor == len(packet)
    assert digest(chunks[1]) == expected["sha256"]
    meta = json.loads(chunks[0])
    assert meta["filename"] == Path(expected["file"]).name
    settings = meta["settings"]
    assert settings.get("exposure", 0) == label["settings"]
    assert len(settings.get("masks", [])) == label["maskCount"]


def inspect_xmp(embedded, expected):
    root = ET.fromstring(embedded.image_resources.get_data(1060))
    recipe = json.loads(root.find(".//{urn:photosuper:develop:1}Recipe").text)
    assert recipe["embedOriginal"] is True
    assert recipe.get("exposure", 0) == expected["settings"]
    assert len(recipe.get("masks", [])) == expected["maskCount"]
    assert embedded.image_resources.get_data(1039)[36:40] == b"acsp"


def reference_axis(a, length, axis):
    # Independently verify the placed layer at its old dimensions. The
    # second edit changes intrinsic aspect; the parent keeps its transform.
    src = np.moveaxis(a, axis, 0)
    if len(src) == length:
        return a
    x = (np.arange(length) + 0.5) * (len(src) / length) - 0.5
    base = np.floor(x).astype(int)
    t = (x - base)[:, None]
    p, q, r, s = (src[np.clip(base + i, 0, len(src)-1)] for i in (-1, 0, 1, 2))
    cubic = q + t * 0.5 * ((r - p) + t * ((2*p - 5*q + 4*r - s) + t * (3*(q-r) + s-p)))
    return np.moveaxis(cubic, 0, axis)


def verify(folder, row, key):
    label = row[key]
    psd = PSDImage.open(folder / label["output"])
    assert psd.depth == label["depth"]
    assert len(psd) == 1 and psd[0].kind == "smartobject"
    layer = psd[0]
    assert layer.smart_object.kind == "data"
    inner = PSDImage.open(io.BytesIO(layer.smart_object.data))
    assert inner._record.header.version == 2
    assert (inner.width, inner.height, inner.depth) == (label["width"], label["height"], label["depth"])
    inspect_original(inner.image_resources.get_data(4990), row, label)
    inspect_xmp(inner, label)
    assert layer.width == psd.width and layer.height == psd.height
    planes = {}
    for channel, descriptor in zip(layer._channels, layer._record.channel_info):
        plane = channel.get_data(layer.width, layer.height, psd.depth, psd._record.header.version)
        planes[descriptor.id] = np.frombuffer(plane, dtype=">f4")
        if key == "scene":
            assert digest(plane) == label["planes"][descriptor.id], descriptor.id
    assert np.all(planes[-1] == 1)
    # The runner uses opaque crops so the inner PSB has exactly three planes.
    data = inner._record.image_data.get_data(inner._record.header)
    assert [digest(x) for x in data] == label["planes"][:3]
    header = psd._record.header
    merged = psd._record.image_data.get_data(header)
    worst = 0.0
    for i, reference in enumerate(data):
        a = np.frombuffer(merged[i], dtype=">f4")
        b = np.frombuffer(reference, dtype=">f4").reshape(inner.height, inner.width).astype(np.float64)
        b = reference_axis(reference_axis(b, layer.width, 1), layer.height, 0).ravel()
        assert np.isfinite(a).all()
        delta = max(np.max(np.abs(arr-b) / np.maximum(1.0, np.abs(b))) for arr in (a, planes[i]))
        worst = max(worst, float(delta))
    assert worst < 1e-5, worst
    return len(layer._channels) + len(data) + 3, worst


def check_source(row):
    # LibRaw's default crop may differ from the manufacturer's aspect crop.
    # Record actual sensor dimensions and the overlap without equating the
    # two engines' colour pipelines or raw margins.
    try:
        with rawpy.imread(row["file"]) as raw:
            shape = raw.raw_image.shape[:2]
            dims = [shape[1], shape[0]]
            source = row["info"]
            expected = [source["sensorWidth"], source["sensorHeight"]]
            return {"rawpy": dims, "sensor": expected, "match": dims == expected}
    except rawpy.LibRawError as error:
        return {"rawpyError": str(error)}


def main():
    folder = Path(sys.argv[1])
    errors = 0
    for line in Path(str(folder) + ".jsonl").read_text().splitlines():
        row = json.loads(line)
        result = {"file": Path(row["file"]).name}
        try:
            if not row["ok"]:
                result["skipped"] = row["error"]
            else:
                assert row["sha256"] == digest(Path(row["file"]).read_bytes())
                result.update(check_source(row))
                scene, a = verify(folder, row, "scene")
                edit, b = verify(folder, row, "edit")
                result.update(ok=True, channels=scene+edit, maxError=max(a, b))
        except Exception as exc:
            errors += 1
            result.update(ok=False, error=repr(exc))
        print(json.dumps(result, ensure_ascii=False), flush=True)
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
