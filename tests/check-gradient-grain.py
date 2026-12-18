"""Independently compare authored fills, Photoshop saves and forced redraws."""
import json
import logging
import sys
from hashlib import sha256
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({case["file"] for case in cases}) == 150
digest = sha256()
total = 0


def read(folder, case):
    path = root / folder / case["file"]
    d = PSDImage.open(path)
    assert len(d) == 2 and d[-1].visible and d[-1].kind == "gradientfill", path
    assert d.depth == case["depth"] and d.color_mode.name == case["mode"].upper(), path
    channels = 4 if path.name.startswith("alpha-") else 3 if case["mode"] == "RGB" else 1
    assert d.channels == channels, path
    fill = d[-1].tagged_blocks.get_data(b"GdFl")
    assert bool(fill.get(b"Dthr")) == case["dither"], path
    if case["dither"]:
        seed = case["i"] + 1 if path.stem.startswith("field-") and case["i"] < 16 else 10001
        assert int(fill[b"noisePreSeed"]) == seed, path
    ramp = fill[b"Grad"]
    assert len(ramp[b"Trns"]) >= 2 and len(ramp[b"Clrs"]) in (2, 3), path
    if channels == 1:
        assert all(b"Gry " in s[b"Clr "] for s in ramp[b"Clrs"]), path
    raw = b"".join(d._record.image_data.get_data(d._record.header))
    assert len(raw) * 8 == d.depth * d.width * d.height * channels, path
    values = np.frombuffer(raw, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
    assert np.isfinite(values).all(), path
    layers = [(l.name, l.bbox, l.opacity, [ch.data for ch in l._channels]) for l in d]
    return raw, len(values), layers


for case in cases:
    original, count, _ = read("input", case)
    returned, _, layers = read("returned", case)
    rebuilt, _, after = read("redraw", case)
    assert layers == after, case["file"]
    assert original == returned == rebuilt, case["file"]
    digest.update(case["file"].encode("ascii"))
    digest.update(returned)
    total += count
print(len(cases), "editable gradients,", total, "identical channel samples,", digest.hexdigest())
