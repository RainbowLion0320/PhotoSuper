"""Check native brightness settings and raw integer / HDR composites."""

import json
from pathlib import Path
import sys
from tone_check import Errors, pair, measure


def check(layer, row):
    assert layer.kind == "brightnesscontrast", row["file"]
    a = row["settings"]
    assert layer.brightness == a["brightness"] and layer.contrast == a["contrast"], row[
        "file"
    ]
    assert bool(layer.use_legacy) == a["useLegacy"], row["file"]


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert (
        len(rows)
        == len(
            {
                (
                    r["mode"],
                    r["depth"],
                    r["settings"]["brightness"],
                    r["settings"]["contrast"],
                    r["settings"]["useLegacy"],
                )
                for r in rows
            }
        )
        == 152
    )
    errors = Errors()
    for row in rows:
        u, v = pair(root, row, check)
        depth = row["depth"]
        if depth == 32 and row["settings"] == dict(
            brightness=10, contrast=98, useLegacy=True
        ):
            assert v.min() < -10 and v.max() > 30, row["file"]
        errors.add(row, measure(u, v, depth), {8: 1, 16: 0.008, 32: 0.008}[depth])
    result = errors.result()
    assert result[8]["mean"] < 0.0001 and result[16]["mean"] < 0.00001
    print(result)
    (root / "verified.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
