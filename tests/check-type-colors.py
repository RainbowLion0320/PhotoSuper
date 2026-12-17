"""Read synthetic Photoshop text blending samples without using PhotoSuper."""

import json
import logging
import sys
from pathlib import Path
import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
items = json.loads((root / "input/cases.json").read_text(encoding="utf8"))
assert len(items) == 47
report = []


def read(folder, item):
    f = root / folder / item["file"]
    d = PSDImage.open(f)
    assert d.depth == item.get("depth", 8) and d.size == (256, 256)
    assert d[-1].kind == "type" and d[-1].text == "Arc in motion", f
    count = 1 if item.get("gray") else 3
    samples = d._record.image_data.get_data(d._record.header)
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[d.depth]
    return (
        np.frombuffer(b"".join(samples[:count]), dtype=dtype).astype(float)
        * {8: 1, 16: 1 / 257, 32: 255}[d.depth]
    )


for item in items:
    a = read("input", item)
    b = read("returned", item)
    error = np.abs(a - b)
    peak = float(error.max())
    mae = float(error.mean())
    report.append(
        dict(
            file=item["file"],
            peak=peak,
            mae=mae,
            samples=error.size,
            exact=int(np.sum(error == 0)),
        )
    )
(root / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
print(
    "pairs",
    len(report),
    "samples",
    sum(x["samples"] for x in report),
    "peak",
    max(x["peak"] for x in report),
    "MAE",
    np.mean([x["mae"] for x in report]),
    "exact",
    sum(x["exact"] for x in report),
)
for row in report:
    assert row["peak"] <= 3 and row["mae"] < 0.35, row
