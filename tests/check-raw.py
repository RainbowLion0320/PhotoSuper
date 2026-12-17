"""Read the browser or WKWebView camera test outputs without PhotoSuper."""
import io
import json
import struct
import sys
from hashlib import sha256
from pathlib import Path
import xml.etree.ElementTree as ET
import zlib

import numpy as np
from psd_tools import PSDImage


def inspect(path, expected, exposure, size, masks):
    psd = PSDImage.open(path)
    assert psd.depth == 16 and psd.size == size
    assert psd[0].kind == "smartobject"
    smart = psd[0].smart_object
    assert smart.kind == "data" and smart.filename.endswith(".psb")
    child = PSDImage.open(io.BytesIO(smart.data))
    assert child.depth == 16 and child.size == size
    packet = child.image_resources.get_data(4990)
    assert packet[:16] == b"PsRW\0PhotoSuper\0"
    version, length, checksum, rawlen, rawcrc, dcplen, _, _ = struct.unpack_from(">8I", packet, 16)
    assert version == 1 and dcplen == 0 and len(packet) == 48 + length + rawlen
    description = packet[48:48+length]
    assert zlib.crc32(description) == checksum
    metadata = json.loads(description)
    recipe = metadata["settings"]
    assert recipe["exposure"] == exposure
    assert len(recipe.get("masks", [])) == masks
    assert zlib.crc32(expected) == rawcrc and packet[48+length:] == expected
    resource = child.image_resources.get_data(1060)
    assert json.loads(ET.fromstring(resource).find(".//{urn:photosuper:develop:1}Recipe").text) == recipe
    assert psd.image_resources.get_data(1039) == child.image_resources.get_data(1039)
    inner = child._record.image_data.get_data(child._record.header)
    composite = psd._record.image_data.get_data(psd._record.header)
    assert inner[:3] == composite[:3] and len(inner) == 3
    assert np.unique(np.frombuffer(inner[0], dtype=">u2")).size > 256
    for descriptor, channel in zip(psd[0]._record.channel_info, psd[0]._channels):
        plane = channel.get_data(*size, 16, psd._record.header.version)
        if descriptor.id == -1:
            assert np.all(np.frombuffer(plane, dtype=">u2") == 65535)
        else:
            assert plane == inner[descriptor.id]
    print(path.name, size, "16-bit RGB, all planes and source bytes verified", sha256(expected).hexdigest())
    return recipe, inner


root = Path("output/playwright")
original = (root / "target.dng").read_bytes()
assert original == (root / "raw-recovered.dng").read_bytes()
first, a = inspect(root / "raw-chart.psd", original, .63, (380, 380), 2)
second, b = inspect(root / "raw-edited.psd", original, -.05, (380, 380), 2)
assert a != b
assert first == {**second, "exposure": .63}
assert first == json.loads((root / "raw-chart.json").read_bytes())
assert first == json.loads(ET.parse(root / "raw-chart.xmp").find(".//{urn:photosuper:develop:1}Recipe").text)
if len(sys.argv) > 1:
    inspect(Path(sys.argv[1]), original, .38, (1008, 672), 0)
