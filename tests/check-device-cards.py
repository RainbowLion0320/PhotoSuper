"""Check editable linear and perceptual overlays at three native depths."""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
methods = {"linear": b"Lnr ", "perceptual": b"Perc"}
assert len(cases) == 6
assert {c["file"] for c in cases} == {f"{key}-{k}.psd" for key in methods for k in (8, 16, 32)}
digest = hashlib.sha256()


def read(directory, case, method):
    path = root / directory / case["file"]
    doc = PSDImage.open(path)
    assert doc.size == (4096, 276) and doc.depth == case["depth"] and doc.channels == 3, path
    assert len(doc) == 70 and all(layer.visible for layer in doc), path
    stops = []
    for layer in list(doc)[1:]:
        effects = [f for f in layer.effects if f.enabled]
        assert [type(f).__name__ for f in effects] == ["GradientOverlay"], path
        data = effects[0].descriptor
        assert data[b"gs99"].enum == methods[method], path
        grad = data[b"Grad"]
        stops.append((int(grad[b"Intr"]), [int(c[b"Lctn"]) for c in grad[b"Clrs"]]))
    raw = b"".join(doc._record.image_data.get_data(doc._record.header))
    if directory == "input":
        digest.update(path.name.encode("ascii"))
        digest.update(raw)
    values = np.frombuffer(raw, dtype={8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]).astype(float)
    assert np.isfinite(values).all()
    rows = values.reshape(3, 69, 4, 4096)
    assert (rows == rows[:, :, :1]).all(), path
    if doc.depth == 16:
        values = np.rint(values * 32768 / 65535)
    return values, stops


# Limit both peak and accumulated error. Compare every sample against
# the independent host resave, not a gamma-corrected screen preview.
limits = {
    "linear": {8: (1, 17), 16: (6, 2254), 32: (.000168, .866)},
    "perceptual": {8: (1, 108), 16: (47, 122977), 32: (.000452, 1.561)},
}
for case in cases:
    method = case["file"].split("-")[0]
    result, stops = read("input", case, method)
    host, reopened = read("returned", case, method)
    assert stops == reopened, case["file"]
    error = abs(result - host)
    maximum, total = limits[method][case["depth"]]
    print(case["file"], "compared", error.size, "differences", np.count_nonzero(error),
          "maximum", error.max(), "sum", error.sum())
    assert error.max() <= maximum and error.sum() <= total * 4, case["file"]

assert digest.hexdigest() == "c802fdb9ebf77c1f952a5de037f785688032511a720cc63423926cbf8e4aedeb"
