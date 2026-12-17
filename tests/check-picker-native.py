"""Independent layer, profile and radiometric checks for the picker fixtures.

Run with <fixture directory> [--browser] after the two Photoshop saves.
The RGB matrix and TRC tags are decoded directly, not with PhotoSuper's CMM.
"""

import json
import struct
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Resource


def read(path, row):
    doc = PSDImage.open(path)
    assert doc.depth == row["depth"] and doc.color_mode.name == row["mode"].upper()
    assert len(doc) == 2 and doc[1].name == "Canvas"
    assert doc.size == (240, 130)
    count = 1 if row["mode"] == "Grayscale" else 3
    layers = []
    for layer in doc:
        assert layer.bbox == (0, 0, *doc.size)
        planes = {i.id: c for i, c in zip(layer._record.channel_info, layer._channels)}
        data = [
            planes[i].get_data(*doc.size, doc.depth, doc.version)
            for i in range(-1, count)
        ]
        pixels = np.frombuffer(
            b"".join(data), dtype={8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
        )
        layers.append(pixels.reshape(count + 1, doc.height, doc.width).astype(float))
    return np.stack(layers), doc.image_resources.get_data(Resource.ICC_PROFILE)


def tags(icc):
    assert icc[36:40] == b"acsp"
    end = 132 + 12 * int.from_bytes(icc[128:132], "big")
    return {k: icc[i : i + n] for k, i, n in struct.iter_unpack(">4sII", icc[132:end])}


def matrix(profile):
    return (
        np.array(
            [
                struct.unpack(">3i", profile[k][8:20])
                for k in (b"rXYZ", b"gXYZ", b"bXYZ")
            ]
        ).T
        / 65536
    )


def linear(trc, v):
    if trc[:4] == b"curv":
        n = int.from_bytes(trc[8:12], "big")
        if n == 0:
            return v
        if n == 1:
            return v ** (int.from_bytes(trc[12:14], "big") / 256)
        return np.interp(
            v, np.linspace(0, 1, n), np.frombuffer(trc, ">u2", n, 12) / 65535
        )
    # The P3 and sGray fixtures use ICC parametric transfer curve type 3.
    assert trc[:4] == b"para" and trc[8:10] == b"\x00\x03"
    g, a, b, c, d = np.array(struct.unpack(">5i", trc[12:32])) / 65536
    return (a * v + b) ** g if v >= d else c * v


def display(icc, values, depth, reference):
    d = tags(icc)
    vals = values / {8: 255, 16: 65535, 32: 1}[depth]
    if depth != 32:
        keys = [b"kTRC"] if len(vals) == 1 else [b"rTRC", b"gTRC", b"bTRC"]
        vals = np.array([linear(d[k], v) for k, v in zip(keys, vals)])
    rgb = (
        np.linalg.solve(reference, matrix(d) @ vals)
        if len(vals) == 3
        else np.repeat(vals, 3)
    )
    return np.interp(np.clip(rgb, 0, 1), reference_curve, np.arange(256))


def rows(path):
    return json.loads((path / "input" / "cases.json").read_text("utf-8"))


def peak(a, b):
    return float(np.max(np.abs(a - b)))


root = Path(sys.argv[1])
srgb = tags(
    PSDImage.open(root / "source" / "edge-picker-srgb-8.psd").image_resources.get_data(
        Resource.ICC_PROFILE
    )
)
reference_curve = np.array([linear(srgb[b"rTRC"], v / 255) for v in range(256)])
out = dict(
    files=0,
    browser=0,
    layerValues=0,
    untouched=0,
    linearized=0,
    peakScreen=0,
    peakRaw={8: 0, 16: 0, 32: 0},
)
previous = {}
for second, directory in enumerate((root, root / "edited")):
    samples = rows(directory)
    assert {(r["depth"], r["profile"]) for r in samples} == {
        (n, p)
        for n in [8, 16, 32]
        for p in ["display-p3", "adobe-rgb", "srgb", "sgray"]
    }
    for r in samples:
        f = r["file"]
        depth = r["depth"]
        before, profile = previous[f] if second else read(root / "source" / f, r)
        sent, orig = read(directory / "input" / f, r)
        back, icc = read(directory / "returned" / (r["name"] + ".psd"), r)
        assert profile == orig, f
        assert np.array_equal(before[1, 1:, 60, 52], r["channels"]), f
        assert np.array_equal(sent[1, 1:, 29, 43], r["expected"]), f
        mask = np.ones_like(before, dtype=bool)
        if second:
            mask[1, 1:, 14:45, :146] = False
        else:
            mask[1, 1:] = False
            assert not np.any(sent[1, 1:] != sent[1, 1:, 29:30, 43:44]), f
        assert np.array_equal(before[mask], sent[mask]), f
        out["untouched"] += int(mask.sum())
        if icc != orig:
            assert not second and depth == 32, f
            trcs = [v for k, v in tags(icc).items() if k.endswith(b"TRC")]
            assert len(trcs) == len(r["expected"]) and all(
                linear(v, 0.5) == 0.5 for v in trcs
            )
            if len(trcs) == 3:
                assert peak(matrix(tags(orig)), matrix(tags(icc))) <= 4 / 65536
            out["linearized"] += 1
        err = peak(sent, back)
        assert err <= (1 if depth == 16 else 0), (f, err)
        out["peakRaw"][depth] = max(err, out["peakRaw"][depth])
        target = np.array(list(bytes.fromhex(r["rendered"][1:])))
        assert r["screen"] == ("#4284ab" if second else "#af5248")
        requested = np.array(list(bytes.fromhex(r["screen"][1:])))
        if r["mode"] == "Grayscale":
            gray = matrix(srgb)[1] @ reference_curve[requested]
            requested = np.repeat(np.interp(gray, reference_curve, np.arange(256)), 3)
        assert peak(target, requested) <= (1 if depth == 8 else 0.51), f
        for data, prof in ((sent, orig), (back, icc)):
            diff = peak(display(prof, data[1, 1:, 29, 43], depth, matrix(srgb)), target)
            assert diff <= 1, (f, diff)
            out["peakScreen"] = max(out["peakScreen"], diff)
        out["files"] += 1
        out["layerValues"] += sent.size
        previous[f] = back, icc
        browser = root / f.replace("edge-picker-", "browser-")
        if not second and "--browser" in sys.argv and browser.exists():
            pixels, tagged = read(browser, r)
            assert np.array_equal(pixels, sent) and tagged == orig, f
            out["browser"] += 1
assert out["files"] == 24
if "--browser" in sys.argv:
    assert out["browser"] == 6
print(json.dumps(out))
