"""Read actual 32-bit channel samples, including the negative parts of the ramps."""

import sys
import logging
import json
from pathlib import Path
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
import numpy as np

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text())


def read(file):
    d = PSDImage.open(file)
    assert d.depth == 32 and len(d) == 2 and d[1].kind == "selectivecolor"
    channels = d._record.image_data.get_data(d._record.header)
    values = np.stack(
        [np.frombuffer(v, dtype=">f4").reshape(d.height, d.width) for v in channels[:3]]
    )
    assert np.isfinite(values).all()
    return values, d[1]._data


assert len(cases) == 32
report = []
for test in cases:
    name = test["key"] + ".psd"
    x, layer = read(root / "input" / name)
    y, returned = read(root / "returned" / name)
    assert layer.data == returned.data and layer.method == returned.method
    diff = np.abs(x - y)
    peak = float(diff.max())
    mae = float(diff.mean())
    typical = float(diff[:, :14, :].max())
    assert peak < 0.02 and typical < 0.00006 and mae < 0.00005, (
        name,
        peak,
        mae,
        typical,
    )
    report.append(
        dict(
            file=name,
            peak=peak,
            mae=mae,
            positive=typical,
            samples=int(diff.size),
            low=float(y.min()),
            high=float(y.max()),
        )
    )
assert min(i["low"] for i in report) < -100 and max(i["high"] for i in report) > 4000
(root / "verified.json").write_text(json.dumps(report, indent=2))
print(
    len(report),
    sum(i["samples"] for i in report),
    max(i["peak"] for i in report),
    max(i["positive"] for i in report),
    max(i["mae"] for i in report),
)
