"""Check dash sizes, units, independent renders and the native Photoshop result."""

import json
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text("utf8"))
assert len(cases) == len({row["file"] for row in cases}) == 9
assert {(c["ppi"], c["position"]) for c in cases} == {
    (p, a) for p in (72, 144, 300) for a in ("center", "inside", "outside")
}


def read(path):
    d = PSDImage.open(path)
    assert d.size == (360, 4800) and d.depth == 8 and len(d) == 51
    headers = []
    for i, l in enumerate(d[1:]):
        assert l.name == f"Row {i}" and l.kind == "shape" and l.stroke.enabled
        s = l.stroke._data
        pattern = s[b"strokeStyleLineDashSet"]
        assert len(pattern) == 2
        w = s[b"strokeStyleLineWidth"]
        offset = s[b"strokeStyleLineDashOffset"]
        units = (
            "Unit._None"
            if i % 10 in {0, 4, 7}
            else "Unit.Points" if i % 10 == 3 else "Unit.Pixels"
        )
        assert all(str(a.unit) == units for a in pattern)
        assert str(offset.unit) == {4: "Unit._None", 7: "Unit.Points"}.get(
            i % 10, "Unit.Pixels"
        )
        assert str(w.unit) == ("Unit.Points" if i // 10 in {2, 3} else "Unit.Pixels")
        headers.append([(v.unit, round(float(v), 4)) for v in [w, offset, *pattern]])
    data = d._record.image_data.get_data(d._record.header)
    assert len(data) == 4
    return headers, np.frombuffer(b"".join(data), dtype=np.uint8).reshape(
        4, 5, 10, 96, 360
    )


samples = 0
for row in cases:
    name = row["file"]
    units, source = read(root / "input" / name)
    for folder in ["rebuilt", "returned"]:
        actual, rgba = read(root / folder / name)
        assert units == actual, (name, folder, "dash descriptors")
        for a, b in [(0, 1), (4, 6), (7, 8)]:
            # Compare equivalent offsets on straight runs. The joins depend
            # on the subpixel origin of each band in the PSD fixed-point grid.
            assert np.array_equal(rgba[:, :, a, :, 60:300], rgba[:, :, b, :, 60:300]), (
                name,
                a,
                b,
            )
        mismatch = np.any(rgba != source, axis=0)
        assert not mismatch.any(), (
            name,
            folder,
            int(mismatch.sum()),
            np.argwhere(mismatch)[:4],
        )
    samples += source.size
print(
    "450 stroke styles,",
    samples,
    "channel bytes match after rebuild and Photoshop save",
)
