"""Independently check editable cutouts and count residual edge differences."""

import json
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text("utf8"))
assert len(cases) == 6
assert {(c["position"], c["alignPixels"]) for c in cases} == {
    (p, a) for p in ("inside", "outside", "plain") for a in [False, True]
}


def read(file):
    d = PSDImage.open(file)
    assert d.size == (512, 512) and d.depth == 8 and len(d) == 65
    for k, l in enumerate(d[1:]):
        assert l.name == f"{k//8}-{k%8}" and l.kind == "shape"
        assert sorted(len(p) for p in l.vector_mask.paths) == [3, 3, 4]
    ps = d._record.image_data.get_data(d._record.header)
    assert len(ps) == 4
    return (
        np.frombuffer(b"".join(ps), dtype=np.uint8)
        .reshape(4, 512, 512)
        .astype(np.int16)
    )


results = []
for row in cases:
    name = row["file"]
    a, b, c = [read(root / s / name) for s in ["input", "rebuilt", "returned"]]
    assert np.array_equal(a, b), (name, "saved redraw changed")
    e = abs(a - c)
    if row["position"] == "plain":
        assert not e.any(), name
    cells = e.max(0).reshape(8, 64, 8, 64).max((1, 3))
    results.append(
        dict(
            file=name,
            peak=int(e.max()),
            sum=int(e.sum()),
            above2=int((e.max(0) > 2).sum()),
            exact=int((cells == 0).sum()),
        )
    )
(root / "verified.json").write_text(json.dumps(results, indent=2))
print(
    "384 shapes rebuilt, exact Photoshop matches",
    sum(r["exact"] for r in results),
    "worst channel step",
    max(r["peak"] for r in results),
)
assert max(r["peak"] for r in results) <= 15
assert sum(r["above2"] for r in results) <= 1106
assert sum(r["exact"] for r in results) >= 224
