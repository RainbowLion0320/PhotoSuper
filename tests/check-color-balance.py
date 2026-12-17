"""Check raw blnc records and all composite/underlying channels in both passes."""

import json
import struct
import sys
from pathlib import Path

import numpy as np
from tone_check import read_plates, measure, Errors

FIELDS = [
    band + "." + channel
    for band in ("shadows", "midtones", "highlights")
    for channel in ("cyanRed", "magentaGreen", "yellowBlue")
]


def compare(root, row, errors):
    name = row["file"]
    a, u, x = read_plates(root / "input" / name, row)
    b, v, y = read_plates(root / "returned" / Path(name).with_suffix(".psd"), row)
    s = row["settings"]
    expected = tuple(s[k] for k in FIELDS) + (int(s["preserveLuminosity"]),)
    for doc in (a, b):
        layer = doc[1]
        assert layer.kind == "colorbalance" and layer.visible, name
        assert struct.unpack_from(">9hB", layer._data.tobytes()) == expected, name
    assert np.array_equal(x, y), name
    if row["mode"] in ("Lab", "CMYK"):
        j = 0 if row["mode"] == "Lab" else 3
        assert np.array_equal(u[j], x[j]) and np.array_equal(v[j], y[j]), name
    if row["depth"] == 32 and row["i"] == 0 and not row["repeat"]:
        assert u.min() < 0 and u.max() > 1 and np.array_equal(u, x), name
    e = measure(u, v, row["depth"])
    errors.add(row, e, {8: 0, 16: 0, 32: 0.0002}[row["depth"]])
    return dict(file=name, mean=float(e.mean()), peak=float(e.max()))


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == len({r["file"] for r in rows}) == 112
    assert {(r["mode"], r["depth"], r["i"]) for r in rows} == {
        (mode, d, i)
        for mode in ("RGB", "CMYK", "Lab")
        for d in ((8, 16, 32) if mode == "RGB" else (8, 16))
        for i in range(16)
    }
    assert len({r["repeat"] for r in rows}) == 1
    errors = Errors()
    details = [compare(root, r, errors) for r in rows]
    result = dict(
        cases=len(rows),
        psb=sum(r["file"].endswith(".psb") for r in rows),
        errors=errors.result(),
    )
    (root / "verified.json").write_text(
        json.dumps(dict(**result, details=details), indent=2) + "\n"
    )
    print(json.dumps(result))


if __name__ == "__main__":
    verify(Path(sys.argv[1] if len(sys.argv) > 1 else "output/color-balance"))
