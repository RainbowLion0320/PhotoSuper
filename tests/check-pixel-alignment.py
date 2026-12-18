"""Check pixel alignment, the untouched drawing paths and all four composite planes."""

import json
import sys
from pathlib import Path
from hashlib import sha256
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len(set(row["file"] for row in cases)) == 10
geometry = {}
colors = {}
count = samples = 0


def read(path, row):
    doc = PSDImage.open(path)
    assert doc.size == (1024, 1024) and doc.depth == 8 and doc.channels == 4
    assert len(doc) == len(row["names"]) + 1
    shapes = []
    for name, layer in zip(row["names"], doc[1:]):
        assert layer.name == name and layer.kind == "shape" and layer.has_vector_mask()
        assert bool(layer.tagged_blocks.get_data(b"sn2P")) == row["on"], (path, name)
        shapes.append(
            [
                [(p.preceding, p.anchor, p.leaving) for p in path]
                for path in layer.vector_mask.paths
            ]
        )
        if row["style"] != "bare":
            assert layer.stroke and layer.stroke.enabled
    planes = doc._record.image_data.get_data(doc._record.header)
    assert len(planes) == 4 and all(len(ch) == 1024**2 for ch in planes)
    return shapes, planes


for row in cases:
    name, style = row["file"], row["style"]
    first, rgba = read(root / "input" / name, row)
    for k in ["rebuilt", "returned"]:
        path = root / k / name
        control, host = read(path, row)
        assert first == control, (name, k, "path changed")
        assert host == rgba, (name, k, "visible pixels changed")
    assert geometry.setdefault(style, first) == first, (
        style,
        "alignment altered the path",
    )
    colors.setdefault(style, set()).add(sha256(b"".join(rgba)).hexdigest())
    count += len(first)
    samples += sum(map(len, rgba))
assert count == 368 and len(colors) == 5 and all(len(v) == 2 for v in colors.values())
print(
    count,
    "editable shapes,",
    samples,
    "identical RGBA components, paths and sn2P verified",
)
