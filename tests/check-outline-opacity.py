"""Check both paints, with and without paper, using independent PSD data."""

import hashlib
import json
from pathlib import Path
import sys

from psd_tools import PSDImage


root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({r["file"] for r in cases}) == 12
digest = hashlib.sha256()
count = 0


def read(path):
    doc = PSDImage.open(path)
    assert doc.size == (448, 448) and doc.depth == 8
    assert doc.channels == (4 if path.stem.endswith("none") else 3)
    assert len(doc) == 50
    for layer in doc[1:]:
        assert layer.visible and layer.kind == "shape" and layer.stroke.enabled
        assert len(layer.vector_mask.paths[0]) == 5
    planes = b"".join(doc._record.image_data.get_data(doc._record.header))
    assert len(planes) == 448 * 448 * doc.channels
    return planes


for case in cases:
    name = case["file"]
    expected = read(root / "returned" / name)
    assert read(root / "input" / name) == expected, name
    digest.update(name.encode("ascii"))
    digest.update(expected)
    count += len(expected)
assert count == 8429568
assert (
    digest.hexdigest()
    == "7b0c4f1cef1b0363c427d3a3d0d032f1700279008ebebad17f27df1a2a24357d"
)
print("12 PSDs, 588 outlined shapes,", count, "identical channel samples")
