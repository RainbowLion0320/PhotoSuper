"""Measure the four straight runs separately from curved dash edges."""
from pathlib import Path
import hashlib
import json
import sys

import numpy as np
from tone_check import PSDImage
from vector_layers import alpha, dash_values


def straight_runs(spec):
    x, y = spec["rx"], spec["ry"]
    # Compare the entire thickness of all four strips. Allow six pixels
    # from either end of each tangent for the curve and its inward cusp.
    return [
        (slice(2 * y + 58, 2 * y + 62), slice(x + 16, x + 51)),
        (slice(y + 16, y + 55), slice(9, 13)),
        (slice(9, 13), slice(x + 16, x + 51)),
        (slice(y + 16, y + 55), slice(2 * x + 54, 2 * x + 58)),
    ]


def check(root):
    rows = json.loads((root / "input" / "curves.json").read_text())
    assert len(rows) == len({row["name"] for row in rows}) == 36
    total, samples, changed, over, peak, error = 0, 0, 0, 0, 0, 0
    digest = hashlib.sha256()
    details = []
    for row in rows:
        key = row["name"]
        a, b = [
            PSDImage.open(root / folder / (key + ".psd"))
            for folder in ("input", "returned")
        ]
        assert a.size == b.size == (row["w"], row["w"])
        assert a.depth == b.depth == 8 and len(a) == len(b) == 73
        n0, error0, worst = changed, error, 0
        for i, (x, y) in enumerate(zip(list(a)[1:], list(b)[1:])):
            assert x.name == f"angle-{i}" and dash_values(x) == dash_values(y), (key, i)
            assert dash_values(y)[4] == i / 1024 and dash_values(y)[-1] == [7, 5]
            encoded = alpha(a, x)
            native = alpha(b, y)
            path = root / "rebuilt" / f"{key}-{i}.bin"
            redraw = np.fromfile(path, dtype=np.uint8).reshape(*native.shape, 2)
            assert np.array_equal(encoded, redraw[:, :, 0]), (key, x.name, "redraw")
            err = np.abs(encoded - native)
            for side, strip in enumerate(straight_runs(row)):
                assert not np.any(err[strip]), (key, x.name, side, err[strip].max())
                digest.update(native[strip].astype(np.uint8).tobytes())
                total += err[strip].size
            samples += err.size
            changed += int(np.count_nonzero(err))
            worst = max(worst, int(err.max()))
            over += int(np.count_nonzero(err > 2))
            error += int(err.sum())
        details.append(dict(name=key, changed=changed-n0, error=error-error0, peak=worst))
        peak = max(worst, peak)
    summary = dict(layers=len(rows)*72, straight=total, sha256=digest.hexdigest(),
                   samples=samples, changed=changed, above2=over, error=error, peak=peak)
    print(summary)
    (root / "verified.json").write_text(json.dumps(dict(summary=summary, details=details), indent=2))
    assert total == 2592 * 592 and samples == 120324096
    assert digest.hexdigest() == "5af5454e3c50e3993b50f33e827ff118a7597da58bc7b55c00eb7f38d81f9e26"
    assert peak <= 34 and changed <= 397784 and over <= 179876 and error <= 1200710


if __name__ == "__main__":
    check(Path(sys.argv[1]))
