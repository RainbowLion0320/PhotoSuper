"""Compare PSD channel values, including alpha and unclipped HDR, without a display conversion."""
import argparse
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import BlendMode
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("root", type=Path)
parser.add_argument("--report", type=Path)
args = parser.parse_args()


def read(folder, spec):
    file = args.root / folder / spec["file"]
    doc = PSDImage.open(file)
    assert doc.depth == spec["depth"] and doc.size == (256, 256), file
    assert len(doc) == (4 if spec.get("transparent") else 2), file
    if "mode" in spec:
        mode = BlendMode[spec["mode"].upper().replace(" ", "_")]
        assert doc[-1].blend_mode == mode, file
        if spec.get("transparent"):
            assert all(layer.opacity == 128 for layer in list(doc)[-3:]), file
    else:
        setting = doc[-1].tagged_blocks.get_data(b"phfl")
        assert setting and setting.density == round(100 * spec["density"]), file
        assert bool(setting.luminosity) == spec["preserveLuminosity"], file
    raw = doc._record.image_data.get_data(doc._record.header)
    assert len(raw) == (4 if spec.get("transparent") else 3), file
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    values = np.frombuffer(b"".join(raw), dtype).astype(float)
    assert np.isfinite(values).all(), file
    if doc.depth == 32 and spec.get("mode") in ("hue", "color", "saturation", "luminosity"):
        assert values.min() < 0 and values.max() > 1, file
    return values * {8: 1, 16: 1 / 257, 32: 255}[doc.depth]


source = args.root / "input" / "cases.json"
cases = json.loads(source.read_text("utf-8"))
assert len(cases) == 44 and len({r["file"] for r in cases}) == len(cases)
results = []
for row in cases:
    a, b = read("input", row), read("returned", row)
    delta = np.abs(a - b)
    depth = row["depth"]
    if "mode" in row:
        limit = {8: 0, 16: 1 / 257 + 1e-10, 32: 0.00015}[depth]
    else:
        limit = {8: 6 if row["preserveLuminosity"] else 1, 16: 0.5, 32: 0.02}[depth]
        assert delta.mean() < 0.02, (row["file"], delta.mean())
    assert delta.max() <= limit, (row["file"], delta.max(), limit)
    results.append(dict(file=row["file"], samples=delta.size, depth=depth,
                        peak=float(delta.max()), mae=float(delta.mean()),
                        exact=int(np.count_nonzero(delta == 0))))
if args.report:
    args.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
print(len(results), "pairs,", sum(q["samples"] for q in results), "samples,",
      sum(q["exact"] for q in results), "identical, peak", max(q["peak"] for q in results),
      "MAE", np.mean([q["mae"] for q in results]))
