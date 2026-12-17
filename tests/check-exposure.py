"""Compare native exposure curves and retained PSD data in Photoshop copies."""

import json
from pathlib import Path
import sys
import numpy as np
from tone_check import Errors, measure, pair


def check(layer, row):
    assert layer.kind == "exposure", row["file"]
    for key, value in row["settings"].items():
        assert getattr(layer._data, key) == float(np.float32(value)), (row["file"], key)


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert (
        len(
            {
                (
                    r["mode"],
                    r["depth"],
                    r["profile"],
                    tuple(sorted(r["settings"].items())),
                )
                for r in rows
            }
        )
        == len(rows)
        == 114
    )
    assert sum(r["file"].endswith(".psb") for r in rows) == 15
    errors = Errors()
    low, high = 0, 0
    for row in rows:
        u, v = pair(root, row, check)
        depth = row["depth"]
        if depth == 32:
            low, high = min(low, v.min()), max(high, v.max())
        errors.add(row, measure(u, v, depth), {8: 1, 16: 0.032, 32: 0.001}[depth])
    result = errors.result()
    assert low < -0.5 and high > 16
    assert result[8]["mean"] < 0.0001 and result[16]["mean"] < 0.0001
    print(result)
    (root / "verified.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
