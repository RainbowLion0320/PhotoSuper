"""Read every alpha sample in the original, native and rerendered inside dashes."""
import json
from pathlib import Path
import sys

import numpy as np
from tone_check import PSDImage
from vector_layers import alpha, dash_values


def check(root):
    keys = json.loads((root / "input" / "cases.json").read_text())
    assert len(keys) == len(set(keys)) == 24
    rows = []
    for key in keys:
        before, after = [
            PSDImage.open(root / part / (key + ".psd")) for part in ("input", "returned")
        ]
        assert before.depth == after.depth == 8
        assert before.size == after.size == (128, 128) and len(before) == len(after)
        for i, (a, b) in enumerate(zip(list(before)[1:], list(after)[1:])):
            sa, sb = dash_values(a), dash_values(b)
            assert sa[:3] == sb[:3] and sa[5] == sb[5]
            assert np.allclose(sa[3:5], sb[3:5], rtol=0, atol=.001), (key, sa[0], sb[3:5])
            assert np.allclose(sa[6], sb[6], rtol=0, atol=.001), (key, sa[0], sb[6])
            src = alpha(before, a)
            host = alpha(after, b)
            path = root / "rebuilt" / f"{key}-{i}.bin"
            redraw = np.fromfile(path, dtype=np.uint8).reshape(*host.shape, 2)
            assert np.array_equal(src, redraw[:, :, 0]), (key, sa[0], "redraw")
            delta = np.abs(src - host)
            rows.append(dict(key=key, layer=sa[0], samples=delta.size, peak=int(delta.max()),
                             different=int(np.count_nonzero(delta)), above2=int((delta>2).sum()),
                             error=int(delta.sum())))
    assert len(rows) == 1995
    report = {}
    for kind in ["caps", "cross", "range"]:
        items = [r for r in rows if r["key"].startswith(kind+"-")]
        stats = {k: sum(x[k] for x in items) for k in ["different", "above2", "error", "samples"]}
        stats.update(peak=max(x["peak"] for x in items), exact=sum(not x["peak"] for x in items))
        print(kind, len(items), stats)
        report[kind] = stats
    (root / "verified.json").write_text(json.dumps(dict(report=report, rows=rows), indent=2))
    assert max(x["peak"] for x in rows) <= 30
    assert sum(x["error"] for x in rows) <= 52000


if __name__ == "__main__":
    check(Path(sys.argv[1]))
