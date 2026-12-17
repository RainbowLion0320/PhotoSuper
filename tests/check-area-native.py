"""Independently read straight layer channels and Photoshop's merged result."""

import argparse
import json
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def read(path, row, host):
    d = PSDImage.open(path)
    mode, depth = row["mode"], row["depth"]
    assert d.color_mode.name == mode.upper() and d.depth == depth
    assert d.size == (1024, 32) and len(d) == 3
    assert d[1].name == "Pixels" and d[1].kind == "pixel" and d[2].name == "Reference"
    assert d[1].visible == (row["second"] or row["method"] != "coverage")
    assert d[2].visible != row["second"] and b"GdFl" in d[2].tagged_blocks
    assert d._psd.version == (2 if row["psb"] and not host else 1)
    n = len(mode)
    dt = {8: "u1", 16: ">u2", 32: ">f4"}[depth]
    scale = {8: 255, 16: 65535, 32: 1}[depth]
    shape = (d.height, d.width)
    merged = (
        np.frombuffer(b"".join(d._record.image_data.get_data(d._record.header)[:n]), dt)
        .astype(float)
        .reshape(n, *shape)
    )

    def layer(l):
        assert l.bbox == (0, 0, *d.size)
        values = {
            int(i.id): np.frombuffer(
                c.get_data(l.width, l.height, depth, d._psd.version), dt
            )
            .astype(float)
            .reshape(shape)
            for i, c in zip(l._record.channel_info, l._channels)
        }
        values.setdefault(-1, np.full(shape, scale, dtype=float))
        return np.stack([values[i] for i in [*range(n), -1]])

    pixels = layer(d[1])
    assert np.isfinite(pixels).all() and np.isfinite(merged).all()
    if not host and not row["second"]:
        # Photoshop may omit a live layer's raster cache entirely on save.
        # Compare the authored caches first, then use real native recomposition.
        np.testing.assert_array_equal(pixels, layer(d[2]), err_msg=str(path))
        if row["method"] == "classic":
            if mode == "CMYK":
                assert np.all(pixels[:3] == scale)
            if depth > 8:
                assert len(np.unique(pixels[3 if mode == "CMYK" else 0, 0])) == 1024
    return pixels, merged, scale


def code(row, i):
    mode, depth = row["mode"], row["depth"]
    c = row["colors"][i]
    if mode == "CMYK":
        values = [1 - c[k] / 100 for k in "cmyk"]
    elif mode == "Lab":
        values = [c["l"] / 100, (c["a"] + 128) / 256, (c["b"] + 128) / 256]
    else:
        values = np.array(list(bytes.fromhex(c[1:]))) / 255
        return values**2.2 if depth == 32 else values
    return np.floor(np.array(values) * 32768 + 0.5) / 32768


def patches(row, old, new, scale):
    mask = np.ones((32, 1024), bool)
    mask[4:28, 31:171] = False
    mask[9, 205:209] = False
    np.testing.assert_array_equal(old[:, mask], new[:, mask])
    np.testing.assert_array_equal(old[-1], new[-1])
    tolerance = 1e-6 if row["depth"] == 32 else 1 / scale
    for x, k in [(31, 3), (50, 2), (110, 0)]:
        np.testing.assert_allclose(
            new[:-1, 15, x] / scale, code(row, k), rtol=0, atol=tolerance
        )
    v = old[:-1, 9, 204:209] / scale
    u = np.array([0, 60, 127, 191, 255]) / 255
    expected = v * (1 - u) + code(row, 1)[:, None] * u
    np.testing.assert_allclose(
        new[:-1, 9, 204:209] / scale, expected, rtol=0, atol=tolerance
    )
    return int(mask.sum()) * (len(new) - 1) + mask.size


def check(root, host, edit):
    previous = {}
    result = []
    for folder in [root, root / "edited"] if edit else [root]:
        rows = json.loads((folder / "input/cases.json").read_text())
        assert len(rows) in (24, 30)
        summary = dict(
            files=len(rows), plates=0, merged=0, unchanged=0, peak=0, maxMean=0
        )
        for row in rows:
            name = row["name"]
            assert row["second"] == (folder != root)
            a, p, m = read(folder / "input" / row["file"], row, False)
            if row["second"]:
                summary["unchanged"] += patches(row, previous[name], a, m)
            if host:
                b, q, _ = read(folder / "returned" / (name + ".psd"), row, True)
                # Adobe's 16-bit round-trip quantizes file words through 0..32768.
                maximum = 1 if row["depth"] == 16 else 0
                assert abs(a - b).max() <= maximum, name
                delta = abs(p - q) * 255 / m
                assert (
                    delta.max() <= (0.01 if row["second"] else 1.0)
                    and delta.mean() < 0.05
                ), (name, delta.max(), delta.mean())
                summary["plates"] += a.size
                summary["merged"] += p.size
                summary["peak"] = max(summary["peak"], float(delta.max()))
                summary["maxMean"] = max(summary["maxMean"], float(delta.mean()))
                previous[name] = b
        result.append(summary)
        print(summary)
    if host:
        (root / "verified.json").write_text(json.dumps(result, indent=2) + "\n")


def browser(root):
    for mode in ["CMYK", "Lab"]:
        for kind in ["fill", "ramp"]:
            path = root / (kind + "-" + mode.lower() + ".psd")
            row = dict(second=True, psb=False, method="classic", mode=mode, depth=16)
            a, _, m = read(path, row, False)
            assert np.all(a[-1] == m)
            if mode == "CMYK":
                assert np.all(a[:3] == m)
                endpoints = [0.2158] * 2 if kind == "fill" else [0.055, 0.945]
                target = a[3]
            else:
                assert np.all(a[2] == 32768)
                endpoints = (
                    [(103.85 + 128) / 256] * 2
                    if kind == "fill"
                    else [233 / 256, 23 / 256]
                )
                target = a[1]
            assert (
                len(np.unique(target)) == 1
                if kind == "fill"
                else len(np.unique(target)) > 512
            )
            np.testing.assert_allclose(
                target[:, [0, -1]] / m, np.tile(endpoints, (32, 1)), rtol=0, atol=2 / m
            )
    print("Browser fills and raster gradients passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--host", action="store_true")
    parser.add_argument("--edit", action="store_true")
    parser.add_argument("--browser", action="store_true")
    args = parser.parse_args()
    check(args.root, args.host or args.edit, args.edit)
    if args.browser:
        browser(args.root)
