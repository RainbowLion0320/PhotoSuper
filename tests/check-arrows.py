"""Validate editable arrow geometry and rendered composites after a Photoshop resave."""

import json, logging, sys
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
root = Path(sys.argv[1])
items = json.loads((root / "input/cases.json").read_text())
assert len(items) == len({e["name"] for e in items}) == 21
report = []


def arrow(entry, item):
    (a,) = entry[b"keyDescriptorList"]
    assert a[b"keyOriginType"] == 4
    assert (
        a[b"keyOriginLineWidthArrowUnitPixels"]
        and a[b"keyOriginLineLengthArrowUnitPixels"]
    )
    assert bool(a[b"keyOriginLineArrowSt"]) == bool(item.get("arrowStart"))
    assert bool(a[b"keyOriginLineArrowEnd"]) == bool(item.get("arrowEnd"))
    for tag, key in [
        ("Weight", "lineWeight"),
        ("ArrWdth", "arrowWidth"),
        ("ArrLngth", "arrowLength"),
        ("ArrConc", "arrowConcavity"),
    ]:
        assert abs(float(a[b"keyOriginLine" + tag.encode()]) - item[key]) < 1e-6, (
            tag,
            item,
        )
    for tag, suffix in [(b"Start", ""), (b"End", "2")]:
        pt = a[b"keyOriginLine" + tag]
        for key, field in [("x", b"Hrzn"), ("y", b"Vrtc")]:
            assert abs(float(pt[field]) - item[key + suffix]) < 0.001


def check(path, item):
    d = PSDImage.open(path)
    assert d.depth == item["depth"] and len(d) == 2 and d.size == (320, 192)
    v = d[1]
    assert v.kind == "shape" and v.name == "LineControl"
    arrow(v.tagged_blocks.get_data(b"vogk"), item)
    arrow(d.image_resources.get_data(3000)[b"keyRootDescriptorList"][0], item)
    (curve,) = v.vector_mask.paths
    assert curve.is_closed()
    assert len(curve) == 4 + 3 * (
        int(bool(item.get("arrowStart"))) + int(bool(item.get("arrowEnd")))
    )
    verts = np.asarray([k.anchor for k in curve]) * [d.height, d.width]
    channels = d._record.image_data.get_data(d._record.header)
    pixels = np.asarray(
        [
            np.frombuffer(c, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
            for c in channels[:3]
        ],
        dtype="f8",
    )
    assert np.isfinite(pixels).all()
    return verts, pixels * {8: 1, 16: 1 / 257, 32: 255}[d.depth]


for item in items:
    name = item["name"]
    u, x = check(root / "input" / name, item)
    v, y = check(root / "returned" / name, item)
    drift = np.abs(u - v).max()
    assert drift < 0.001, (name, drift)
    error = np.abs(x - y)
    assert error.max() <= 2.01, (name, error.max())
    report.append(
        dict(
            file=name,
            knots=len(u),
            drift=float(drift),
            peak=float(error.max()),
            mae=float(error.mean()),
            samples=int(error.size),
        )
    )
(root / "verified.json").write_text(json.dumps(report, indent=2))
print(
    len(report),
    sum(e["samples"] for e in report),
    sum(e["knots"] for e in report),
    max(e["peak"] for e in report),
    max(e["drift"] for e in report),
)
