"""Read the native color descriptors, unassociated layer samples and merged planes separately.
Usage: python tests/check-shape-color.py DIRECTORY [--host] [--edit] [--native]
"""

import argparse
import json
import logging
import math
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)


def descriptor(actual, wanted, mode):
    kind, keys = (
        (b"CMYC", (b"Cyn ", b"Mgnt", b"Ylw ", b"Blck"))
        if mode == "CMYK"
        else (b"LbCl", (b"Lmnc", b"A   ", b"B   "))
    )
    assert actual.classID == kind
    for name, k in zip(mode.lower(), keys):
        assert math.isclose(float(actual[k]), wanted[name], abs_tol=1e-6), (
            name,
            actual[k],
            wanted[name],
        )


def samples(color, mode, depth):
    # Use integers throughout so edge cases do not depend on binary
    # representation of the hundredths in the document's descriptor.
    values = [round(color[k] * 100) for k in mode.lower()]
    if mode == "CMYK":
        frac = [(10000 - n, 10000) for n in values]
    else:
        frac = [(values[0], 10000)] + [(v + 12800, 25600) for v in values[1:]]
    words = [(n * 32768 + d // 2) // d for n, d in frac]
    return np.array([(w * (2**depth - 1) + 16384) // 32768 for w in words])


def layers(l, n, depth):
    channels = []
    for k in range(n):
        i = next(i for i, t in enumerate(l._record.channel_info) if t.id == k)
        raw = l._channels[i].get_data(l.width, l.height, depth, l._psd.version)
        channels.append(
            np.frombuffer(raw, "u1" if depth == 8 else ">u2").reshape(l.height, l.width)
        )
    return np.stack(channels)


def inspect(path, case, host):
    d = PSDImage.open(path)
    m = case["mode"]
    depth = case["depth"]
    assert d.depth == depth and d.color_mode.name.upper() == m.upper()
    assert d._psd.version == (2 if path.suffix == ".psb" else 1)
    assert len(d) == len(case["data"]) + 2 and d.width == d.height == 96
    table = {l.name: l for l in d}
    descriptor(
        table["Paper"].tagged_blocks.get_data(b"SoCo")[b"Clr "], case["paper"], m
    )
    n = len(m)
    want = np.zeros((n, d.height, d.width), np.int32)
    for z in case["data"]:
        l = table[z["label"]]
        assert l.kind == "shape" and l.has_vector_mask()
        fill = l.tagged_blocks.get_data(b"vscg")
        stroke = l.tagged_blocks.get_data(b"vstk")
        descriptor(fill[b"Clr "], z["fill"], m)
        descriptor(stroke[b"strokeStyleContent"][b"Clr "], z["stroke"], m)
        x, y = z["x"], z["y"]
        tile = want[:, y : y + 12, x : x + 12]
        tile[:] = samples(z["stroke"], m, depth)[:, None, None]
        tile[:, 2:10, 2:10] = samples(z["fill"], m, depth)[:, None, None]
        # Photoshop is free to discard raster caches of live shape layers.
        if not host:
            ax, ay = x - l._record.left, y - l._record.top
            a = layers(l, n, depth)[:, ay : ay + 12, ax : ax + 12].astype(np.int32)
            # Both sets of raw CMYK planes store zero ink as paper white.
            np.testing.assert_array_equal(a, tile, err_msg=f"{path} {l.name}")
    raw = d._record.image_data.get_data(d._record.header)
    composite = np.frombuffer(b"".join(raw[:n]), "u1" if depth == 8 else ">u2").reshape(
        want.shape
    )
    np.testing.assert_array_equal(composite, want, err_msg=str(path))
    return want.size


def check(root, host, native=False):
    cases = json.loads((root / "input/cases.json").read_text())
    assert len(cases) == 8
    count = 0
    for case in cases:
        f = root / "input" / case["name"]
        count += inspect(f, case, False)
        if host:
            count += inspect(
                (root / "returned" / f.name).with_suffix(".psd"), case, True
            )
        if native:
            # Photoshop changes only this layer. The remaining plates
            # and every other live descriptor must still agree.
            item = case["data"][-1]
            assert item["label"] == "Swatch 63"
            if case["mode"] == "CMYK":
                item["fill"] = dict(c=10, m=2, y=78, k=5)
                item["stroke"] = dict(c=12, m=90, y=40, k=17.23)
            else:
                item["fill"] = dict(l=42.13, a=22.4, b=34)
                item["stroke"] = dict(l=56, a=-17, b=109)
            count += inspect((root / "native" / f.name).with_suffix(".psd"), case, True)
    print(
        root,
        len(cases),
        "documents",
        sum(len(c["data"]) for c in cases),
        "shapes",
        count,
        "composite samples",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--host", action="store_true")
    parser.add_argument("--edit", action="store_true")
    parser.add_argument("--native", action="store_true")
    args = parser.parse_args()
    check(args.root, args.host or args.native)
    if args.edit or args.native:
        check(args.root / "edited", args.host or args.native, args.native)
