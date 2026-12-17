"""Compare rendered inside dashes before and after an independent Photoshop round trip."""

import json
from pathlib import Path
import sys

import numpy as np
from tone_check import PSDImage
from vector_layers import alpha, dash_values


def check(root):
    keys = json.loads((root / "input" / "cases.json").read_text())
    assert len(set(keys)) == len(keys) == 12
    rows = []
    for key in keys:
        a, b = [
            PSDImage.open(root / folder / (key + ".psd"))
            for folder in ("input", "returned")
        ]
        assert a.depth == b.depth == 8 and a.size == b.size and len(a) == len(b) == 33
        for i, (x, y) in enumerate(zip(list(a)[1:], list(b)[1:])):
            assert dash_values(x) == dash_values(y), (key, x.name)
            encoded = alpha(a, x)
            native = alpha(b, y)
            path = root / "rebuilt" / f"{key}-{i}.bin"
            redraw = np.fromfile(path, dtype=np.uint8).reshape(*native.shape, 2)
            assert np.array_equal(encoded, redraw[:, :, 0]), (key, x.name)
            err = np.abs(encoded - native)
            rows.append(
                dict(
                    file=key,
                    layer=x.name,
                    samples=err.size,
                    total=int(err.sum()),
                    peak=int(err.max()),
                    changed=int(np.count_nonzero(err)),
                    above2=int(np.count_nonzero(err > 2)),
                )
            )
    totals = {k: sum(r[k] for r in rows) for k in ("samples", "total", "changed", "above2")}
    totals["exact"] = sum(r["peak"] == 0 for r in rows)
    totals["peak"] = max(r["peak"] for r in rows)
    print(len(keys), len(rows), totals)
    assert totals["samples"] == 23372032 and totals["exact"] >= 35
    assert totals["total"] <= 68000 and totals["above2"] <= 8800 and totals["peak"] <= 31
    result = json.dumps(dict(summary=totals, results=rows), indent=2)
    (root / "verified.json").write_text(result, encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
