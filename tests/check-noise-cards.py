"""Check the raw planes and cross-depth transfer of editable noise gradients."""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({case["file"] for case in cases}) == 6
digest = hashlib.sha256()


def read(directory, case):
    path = root / directory / case["file"]
    d = PSDImage.open(path)
    assert d.size == (4096, 75) and d.depth == case["depth"] and d.channels == 3
    assert len(d) == 26 and all(layer.visible for layer in d), path
    for layer in list(d)[1:]:
        assert [type(f).__name__ for f in layer.effects if f.enabled] == ["GradientOverlay"], path
    raw = b"".join(d._record.image_data.get_data(d._record.header))
    if directory == "input":
        digest.update(path.name.encode("ascii"))
        digest.update(raw)
    values = np.frombuffer(raw, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth]).astype(float)
    assert values.size == 3 * 4096 * 75 and np.isfinite(values).all()
    triple = values.reshape(3, 25, 3, 4096)
    assert (triple == triple[:, :, :1]).all(), path
    if d.depth == 16:
        values = np.rint(values * 32768 / 65535)
    return values


def transfer(planes):
    # The integer and float effects share one painted-word table.
    fixed = np.floor(planes[16] * 255 / 128 + .5)
    assert np.array_equal(planes[8], np.floor(fixed / 256 + .5))
    sample = np.float32(fixed) * np.float32(1 / 65280)
    assert np.array_equal(planes[32], 1 - np.float32(1 - sample))


data = {}
for case in cases:
    result = read("input", case)
    original = read("returned", case)
    key = case["file"].split("-")[0]
    ours, theirs = data.setdefault(key, ({}, {}))
    depth = case["depth"]
    ours[depth] = result
    theirs[depth] = original
    error = abs(result - original)
    hits = int(np.count_nonzero(error))
    limit = 1 if key == "rgb" else 13
    assert error.max() <= {8: 1, 16: limit, 32: limit / 32768 + 1 / 65280}[depth], case["file"]
    assert hits <= (9 if depth == 8 else 540), case["file"]
    print(case["file"], "compared", error.size, "differences", hits, "maximum", error.max())

for card, host in data.values():
    transfer(card)
    transfer(host)
assert digest.hexdigest() == "8624e17e28c0d7598686cc9a3213a56e3c9b4c8f822f9ee78f29bef22bb5052b"
