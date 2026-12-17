"""Read all six grayscale mix values, the tint record, and raw samples."""

import json
from pathlib import Path
import sys
from tone_check import Errors, pair, measure


def check(layer, row):
    assert layer.kind == "blackandwhite", row["file"]
    data = layer._data
    settings = row["settings"]
    for key, name in zip(
        [b"Rd  ", b"Yllw", b"Grn ", b"Cyn ", b"Bl  ", b"Mgnt"],
        ["reds", "yellows", "greens", "cyans", "blues", "magentas"],
    ):
        assert int(data[key]) == settings[name], row["file"]
    assert bool(data[b"useTint"]) == settings["useTint"]
    color = bytes.fromhex(settings["tintColor"][1:])
    for key, v in zip([b"Rd  ", b"Grn ", b"Bl  "], color):
        assert abs(float(data[b"tintColor"][key]) - v) < 0.0001, row["file"]


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert (
        len(rows)
        == len({(r["depth"], tuple(sorted(r["settings"].items()))) for r in rows})
        == 81
    )
    errors = Errors()
    for row in rows:
        u, v = pair(root, row, check)
        depth = row["depth"]
        errors.add(row, measure(u, v, depth), 0.0001 if depth == 32 else 0)
    result = errors.result()
    print(result)
    (root / "verified.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
