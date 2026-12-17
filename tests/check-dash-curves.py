"""Check editable geometry and the native recomposed stroke (no app codec)."""

import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.WARNING)


def editable(layer):
    assert layer.kind == "shape" and len(layer.vector_mask.paths) == 1
    path = layer.vector_mask.paths[0]
    assert not path.is_closed() and 3 <= len(path) <= 6
    stroke = layer.tagged_blocks.get_data(b"vstk")
    assert stroke[b"strokeStyleLineAlignment"].enum == b"strokeStyleAlignCenter"
    result = [
        stroke[k].value for k in (b"strokeStyleLineWidth", b"strokeStyleLineDashOffset")
    ]
    result.extend(t.value for t in stroke[b"strokeStyleLineDashSet"])
    assert len(result) == 4 and result[0] > 0
    return layer.name, tuple((k.preceding, k.anchor, k.leaving) for k in path), result


def alpha(doc, layer):
    plane = np.zeros((doc.height, doc.width), np.int16)
    x, y, u, v = layer.bbox
    row = layer._channels[[c.id for c in layer._record.channel_info].index(-1)]
    data = np.frombuffer(
        row.get_data(layer.width, layer.height, doc.depth, doc.version), np.uint8
    )
    i, j = max(0, x), max(0, y)
    r, s = min(doc.width, u), min(doc.height, v)
    assert i < r and j < s
    plane[j:s, i:r] = data.reshape(layer.height, layer.width)[
        j - y : s - y, i - x : r - x
    ]
    assert plane.any()
    return plane


root = Path(sys.argv[1])
files = json.loads((root / "input" / "cases.json").read_text())
report = []
for name in files:
    before, after = [
        PSDImage.open(root / k / (name + ".psd")) for k in ("input", "returned")
    ]
    for doc in before, after:
        assert doc.size == (432, 186) and doc.depth == 8 and doc.version == 1
    for a, b in zip(list(before)[1:], list(after)[1:], strict=True):
        assert editable(a) == editable(b), (name, editable(a), editable(b))
        delta = np.abs(alpha(before, a) - alpha(after, b))
        y, x = np.unravel_index(delta.argmax(), delta.shape)
        # All non-collinear handles end before x=300. Measure accumulated
        # phase error separately from coverage on the curved part.
        tail = delta[:, 300:410]
        report.append(
            dict(
                file=name,
                layer=a.name,
                samples=delta.size,
                total=int(delta.sum()),
                peak=int(delta.max()),
                x=int(x),
                y=int(y),
                tail=int(tail.max()),
                tailSum=int(tail.sum()),
                above2=int((delta > 2).sum()),
                above50=int((delta > 50).sum()),
            )
        )
summary = {
    k: sum(r[k] for r in report)
    for k in ("samples", "total", "above2", "above50", "tailSum")
}
for k in ("peak", "tail"):
    summary[k] = max(r[k] for r in report)
summary.update(
    files=len(files), layers=len(report), mae=summary["total"] / summary["samples"]
)
(root / "verified.json").write_text(
    json.dumps(dict(summary=summary, results=report), indent=2)
)
print(summary)
assert len(files) == 18 and len(report) == 750

assert summary["mae"] < 0.0125 and summary["above2"] < 90000
assert summary["tail"] <= 30 and summary["above50"] <= 8 and summary["peak"] <= 80
assert max(r["peak"] for r in report if r["file"].startswith("bend-")) <= 45
