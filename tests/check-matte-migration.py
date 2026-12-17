"""Independent PSD merged sample check, including RGB in fully clear pixels."""

import json
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

if not __debug__:
    raise RuntimeError("Enable assertions")
TYPES.pop(1074, None)
root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_bytes())
assert len(cases) == 10


def merged(path, depth):
    psd = PSDImage.open(path)
    assert psd.depth == depth and psd.size == (256, 144) and len(psd) == 5
    planes = psd._record.image_data.get_data(psd._record.header)
    return np.stack(
        [
            np.frombuffer(
                channel, dtype={8: "u1", 16: ">u2", 32: ">f4"}[depth]
            ).reshape(psd.height, psd.width)
            for channel in planes
        ],
        axis=2,
    ).astype(np.float64)


total = identical = 0
for case in cases:
    name, depth, mode = case["file"], case["depth"], case["mode"]
    a = merged(root / "input" / name, depth)
    b = merged(root / "returned" / name, depth)
    assert a.shape == b.shape
    assert a.shape[-1] == {"RGB": 4, "CMYK": 5, "Lab": 4, "Grayscale": 2}[mode]
    assert np.unique(a[0, :, -1]).size == 256
    assert np.array_equal(a[0, 0, :], b[0, 0, :]), name
    assert np.all(a[32:42] == a[0, 0, :]) and np.all(b[32:42] == b[0, 0, :]), name
    delta = np.abs(a - b)
    limit = {8: 1, 16: 3, 32: 1.3e-7}[depth]
    if depth == 8 and mode in ("RGB", "Grayscale"):
        limit = 0
    assert np.max(delta) <= limit, (name, delta.max())
    assert (
        np.max(delta[:, :, -1])
        <= {8: 0, 16: 1, 32: np.finfo(np.float32).eps / 4}[depth]
    ), name
    case["rawPeak"] = float(delta.max())
    case["samples"] = int(delta.size)
    case["identical"] = int(np.count_nonzero(delta == 0))
    total += delta.size
    identical += case["identical"]
(root / "verified.json").write_text(json.dumps(cases, indent=2), encoding="utf8")
print(len(cases), "files", total, "samples", identical, "identical")
