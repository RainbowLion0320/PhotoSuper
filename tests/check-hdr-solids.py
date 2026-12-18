"""Check the actual raw PSD planes, vector data and kept layer channels."""
from hashlib import sha256
from pathlib import Path
import json
import logging
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({c["file"] for c in cases}) == 47
digest = sha256()
total = 0
worst = 0.0


def color(layer):
    assert layer.kind == "shape" and layer.has_vector_mask()
    rgb = layer.tagged_blocks.get_data(b"vscg")[b"Clr "]
    if b"redFloat" in rgb:
        values = [float(rgb[k]) for k in (b"redFloat", b"greenFloat", b"blueFloat")]
    else:
        values = [float(rgb[k]) / 255 for k in (b"Rd  ", b"Grn ", b"Bl  ")]
    return np.asarray(values, dtype="f4")


def read(directory, case):
    path = root / directory / case["file"]
    d = PSDImage.open(path)
    assert d.depth == 32 and d.size == (256, case["height"]) and d.channels in (3, 4), path
    assert all(layer.visible for layer in d)
    if "stripes" in case:
        assert len(d) == 17
        for layer, stripe in zip(d[1:], case["stripes"]):
            assert np.array_equal(color(layer), np.asarray(stripe, dtype="f4")), path
    else:
        _, kind, amount = path.stem.split("-")
        assert len(d) == 2 and d[-1].opacity == int(amount)
        if kind == "shape":
            rgb = [-0.0425, 1.85, 0.11017014] if amount == "203" else [0.11017014, 0.24541, 0.47341]
            assert np.array_equal(color(d[-1]), np.asarray(rgb, dtype="f4")), path
        else:
            assert d[-1].kind == "pixel"
    raw = b"".join(d._record.image_data.get_data(d._record.header))
    assert len(raw) == d.width * d.height * d.channels * 4
    values = np.frombuffer(raw, dtype=">f4").reshape(d.channels, -1)
    assert np.isfinite(values).all()
    if d.channels == 3:
        values = np.vstack([values, np.ones_like(values[0])])
    layers = [(layer.name, layer.bbox, layer.opacity, [c.data for c in layer._channels]) for layer in d]
    return raw, values, layers


for case in cases:
    original = read("input", case)
    native = read("returned", case)
    rebuilt = read("redraw", case)
    assert native[0] == rebuilt[0] and native[2] == rebuilt[2], case["file"]
    worst = max(worst, float(np.max(np.abs(native[1] - original[1]))))
    digest.update(case["file"].encode("ascii"))
    digest.update(native[0])
    total += len(native[0]) // 4
assert worst <= 4e-7
assert total == 720896 and digest.hexdigest() == "e63fd56101ff9c2ebc6180f20073b665fd668b748f4d08505cff6a68cda33832"
print(len(cases), "HDR files, initial max", worst, "after native save and forced redraw", total, "identical")
