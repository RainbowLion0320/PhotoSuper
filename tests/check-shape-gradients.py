"""Check live stop records plus actual PS recomposition of synthetic ramps.
Usage: python tests/check-shape-gradients.py DIRECTORY [--host] [--edit]
"""

import argparse
import hashlib
import json
import logging
import math
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
METHODS = {
    "classic": b"Gcls",
    "perceptual": b"Perc",
    "linear": b"Lnr ",
    "smooth": b"Smoo",
}
SPACES = {
    "CMYK": (b"CMYC", [b"Cyn ", b"Mgnt", b"Ylw ", b"Blck"]),
    "Lab": (b"LbCl", [b"Lmnc", b"A   ", b"B   "]),
    "RGB": (b"RGBC", [b"Rd  ", b"Grn ", b"Bl  "]),
}


def check_color(c, mode, want, host):
    # Photoshop adopts RGB stops into the document space on its first save.
    if isinstance(want, str) and not host:
        mode = "RGB"
        want = dict(zip("rgb", bytes.fromhex(want[1:])))
    kind, keys = SPACES[mode]
    assert c.classID == kind, (c.classID, mode)
    values = {name: float(c[key]) for name, key in zip(mode.lower(), keys)}
    if isinstance(want, dict):
        for k, v in values.items():
            assert math.isclose(v, want[k], abs_tol=1e-6), (values, want)
    return values


def inspect(path, r, host=False):
    d = PSDImage.open(path)
    assert d.depth == r["depth"] and d.color_mode.name.upper() == r["mode"].upper()
    assert d._psd.version == (2 if path.suffix == ".psb" else 1)
    assert len(d) == 2 and d[-1].name == "Live"
    profile = d.image_resources.get_data(1039)
    if r["model"] == "press":
        assert hashlib.sha256(profile).hexdigest() == r["icc"]
    else:
        assert profile is None
    l = d[-1]
    outline = r["type"] == "outline"
    if outline:
        assert l.has_vector_mask()
        stroke = l.tagged_blocks.get_data(b"vstk")
        assert stroke[b"strokeEnabled"]
        g = stroke[b"strokeStyleContent"]
    else:
        g = l.tagged_blocks.get_data(b"GdFl")
    assert g[b"gradientsInterpolationMethod"].enum == METHODS[r["method"]], path
    assert bool(g.get(b"Rvrs", False)) == (outline != r["second"])
    s = g[b"Grad"][b"Clrs"]
    a = g[b"Grad"][b"Trns"]
    assert [int(x[b"Lctn"]) for x in s] == [
        0,
        1024,
        3072 if r["second"] else 2560,
        4096,
    ]
    assert [int(x[b"Mdpn"]) for x in s] == [50, 44 if r["second"] else 25, 83, 50]
    if r["type"] == "alpha":
        assert [int(x[b"Lctn"]) for x in a] == [0, 2048, 4096]
        assert [math.floor(float(x[b"Opct"]) * 255 / 100 + 0.5) for x in a] == [
            235,
            79,
            179,
        ]
    else:
        assert all(float(x[b"Opct"]) == 100 for x in a)
    colors = [
        check_color(x[b"Clr "], r["mode"], v, host) for x, v in zip(s, r["colors"])
    ]
    data = b"".join(d._record.image_data.get_data(d._record.header))
    dtype = "u1" if d.depth == 8 else ">u2"
    p = (
        np.frombuffer(data, dtype)
        .astype(np.int32)
        .reshape(d.channels, d.height, d.width)
    )
    if not host and r["type"] in ("native", "hex"):
        for k in range(len(r["mode"])):
            i = next(i for i, t in enumerate(l._record.channel_info) if t.id == k)
            plane = l._channels[i].get_data(l.width, l.height, d.depth, d._psd.version)
            np.testing.assert_array_equal(
                p[k],
                np.frombuffer(plane, dtype).reshape(d.height, d.width),
                err_msg=str(path),
            )
    return p, colors


def check(base, host, again=False):
    previous = {}
    for root in [base, base / "edited"] if again else [base]:
        cases = json.loads((root / "input/cases.json").read_text())
        assert len(cases) in (38, 102)
        stats = {}
        for r in cases:
            f = root / "input" / r["file"]
            p, colors = inspect(f, r)
            if host:
                if r["second"]:
                    before = previous[r["stem"]]
                    assert colors[:1] + colors[2:] == before[:1] + before[2:], f
                q, previous[r["stem"]] = inspect(
                    root / "returned" / (r["stem"] + ".psd"), r, True
                )
                delta = np.abs(p - q) / (257 if r["depth"] == 16 else 1)
                summary = stats.setdefault(
                    r["type"], dict(files=0, samples=0, maxMean=0, peak=0)
                )
                summary["files"] += 1
                summary["samples"] += int(delta.size)
                summary["maxMean"] = max(summary["maxMean"], float(delta.mean()))
                summary["peak"] = max(summary["peak"], float(delta.max()))
                assert delta.max() <= 2 and delta.mean() <= 0.5, (
                    f,
                    delta.mean(),
                    delta.max(),
                )
        print(root, len(cases), stats)
        if host:
            (root / "verified.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--host", action="store_true")
    parser.add_argument("--edit", action="store_true")
    args = parser.parse_args()
    check(args.root, args.host, args.edit)
