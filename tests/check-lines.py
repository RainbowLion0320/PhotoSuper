"""Inspect live line metadata independently in app saves and Adobe resaves."""

from pathlib import Path
import json, logging, sys
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
import numpy as np

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
root = Path(sys.argv[1])
names = json.loads((root / "input/cases.json").read_text())
assert len(set(names)) == len(names) == 12
report = []


def line(record, i):
    (entry,) = record[b"keyDescriptorList"]
    assert entry[b"keyOriginType"] == 4
    assert not entry[b"keyOriginLineArrowSt"]
    assert not entry[b"keyOriginLineArrowEnd"]
    assert entry[b"keyOriginLineWeight"] == 4 + i
    for key, x, y in [
        (b"keyOriginLineStart", 38 + i, 28 + i),
        (b"keyOriginLineEnd", 230 - i, 139 + i),
    ]:
        point = entry[key]
        assert abs(float(point[b"Hrzn"]) - x) < 0.001
        assert abs(float(point[b"Vrtc"]) - y) < 0.001


def read(path):
    doc = PSDImage.open(path)
    assert doc.size == (320, 192) and len(doc) == 3
    assert doc._record.header.version == (2 if path.suffix == ".psb" else 1)
    assert doc.depth == int(path.stem.split("-")[2])
    paths = doc.image_resources.get_data(3000)[b"keyRootDescriptorList"]
    assert len(paths) == 2
    for i, layer in enumerate(list(doc)[1:]):
        assert layer.kind == "shape" and layer.name == "Line " + str(i)
        line(layer.tagged_blocks.get_data(b"vogk"), i)
        assert (
            len(layer.vector_mask.paths) == 1 and len(layer.vector_mask.paths[0]) == 4
        )
        line(paths[i], i)
        assert 2000 + i in doc.image_resources
    channels = doc._record.image_data.get_data(doc._record.header)
    image = np.array(
        [
            np.frombuffer(x, dtype={8: "u1", 16: ">u2", 32: ">f4"}[doc.depth])
            for x in channels[:3]
        ],
        dtype="f8",
    )
    assert np.isfinite(image).all()
    return image * {8: 1, 16: 1 / 257, 32: 255}[doc.depth]


for name in names:
    a = read(root / "input" / name)
    b = read(root / "returned" / (Path(name).stem + ".psd"))
    delta = np.abs(a - b)
    assert delta.max() <= 2.001, (name, delta.max())
    report.append(
        dict(
            file=name,
            samples=int(a.size),
            peak=float(delta.max()),
            mae=float(delta.mean()),
        )
    )
(root / "verified.json").write_text(json.dumps(report, indent=2))
print(len(report), sum(r["samples"] for r in report), max(r["peak"] for r in report))
