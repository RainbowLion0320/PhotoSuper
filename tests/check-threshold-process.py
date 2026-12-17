"""Check native decision boundaries after a real Photoshop save."""

import json
from pathlib import Path
import sys
import numpy as np
from tone_check import pair


def check(layer, row):
    assert layer.kind == "threshold" and layer.threshold == row["level"], row["file"]


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    cases = set()
    pixels = samples = 0
    for r in rows:
        f = r["file"]
        cases.add((r["mode"], r["depth"], r["level"]))
        a, b = pair(root, r, check)
        assert np.array_equal(a, b), (f, np.count_nonzero(a != b))
        v = a[-1] if r["mode"] == "CMYK" else a[0]
        assert set(np.unique(v)) == {0, 2 ** r["depth"] - 1}, f
        pixels += v.size
        samples += a.size
    assert len(rows) == len(cases) == 88
    result = dict(cases=len(cases), pixels=pixels, samples=samples, changed=0)
    print(result)
    (root / "verified.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
