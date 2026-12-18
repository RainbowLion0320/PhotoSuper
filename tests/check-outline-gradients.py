"""Check authored shapes and a forced redraw after an external Photoshop save."""
from hashlib import sha256
from pathlib import Path
import json
import sys

import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({c["file"] for c in cases}) == 4
digest = sha256()


def read(path):
    doc = PSDImage.open(path)
    assert doc.depth == 8 and doc.size == (1024, 512) and doc.channels == 4, path
    assert len(doc) == 33 and len({l.name for l in doc}) == 33
    for layer in doc[1:]:
        assert layer.kind == "shape" and layer.visible and layer.has_vector_mask()
        assert layer.has_stroke() and layer.stroke.enabled
        assert layer.stroke.line_alignment.name == ("INNER" if path.stem.startswith("inside") else "OUTER")
        grad = layer.tagged_blocks.get_data(b"vscg")
        assert bool(grad.get(b"Dthr", False)) == ("dither" in path.stem)
        assert len(grad[b"Grad"][b"Trns"]) == 2
    raw = b"".join(doc._record.image_data.get_data(doc._record.header))
    assert len(raw) == 4 * 1024 * 512
    return raw


for case in cases:
    name = case["file"]
    before = read(root / "input" / name)
    host = read(root / "returned" / name)
    rebuilt = read(root / "redraw" / name)
    digest.update(name.encode("ascii"))
    digest.update(before)
    difference = abs(np.frombuffer(host, dtype="u1").astype(int) - np.frombuffer(before, dtype="u1"))
    print(name, "max", difference.max(), "changed", np.count_nonzero(difference),
          "redrawn after Photoshop", len(host), "values", rebuilt == host)
    assert before == host == rebuilt, name

assert digest.hexdigest() == "9b1638c77017817e866cb7ef3fad3d6e8b3260849830885f81650ff1f5d5b7fb"
