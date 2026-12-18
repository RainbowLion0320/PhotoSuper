"""Compare each shape, regenerated pixels and the Photoshop return including transparency."""

import json
from hashlib import sha256
from pathlib import Path
import sys

from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len(set(c["file"] for c in cases)) == 18
digest = sha256()
samples = 0


def read(file, w, h):
    doc = PSDImage.open(file)
    assert doc.size == (w, h) and doc.depth == 8 and doc.channels == 4 and len(doc) == 2
    layer = next(l for l in doc if l.kind == "shape")
    assert layer.visible and layer.name == "Outline" and layer.has_vector_mask()
    paths = layer.vector_mask.paths
    assert len(paths) == 1
    control = [(k.preceding, k.anchor, k.leaving) for k in paths[0]]
    planes = doc._record.image_data.get_data(doc._record.header)
    assert len(planes) == 4 and all(len(p) == w * h for p in planes)
    return control, planes


for row in cases:
    name, w, h = row["file"], row["width"], row["height"]
    adobe = read(root / "returned" / name, w, h)
    for group in ["input", "rebuilt"]:
        points, rgba = read(root / group / name, w, h)
        assert points == adobe[0], (name, group, "geometry")
        assert rgba == adobe[1], (name, group, "colors or alpha")
    digest.update(name.encode("ascii"))
    digest.update(adobe[1][-1])
    samples += 4 * w * h
print(
    len(cases),
    "editable shapes,",
    samples,
    "identical RGBA components, SHA-256 of alpha",
    digest.hexdigest(),
)
