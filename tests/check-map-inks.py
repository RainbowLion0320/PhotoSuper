"""Read grdm ink words, saved/embedded layer records and composite planes with psd-tools."""

import argparse
import json
import logging
from io import BytesIO
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.WARNING)


def read(path, row, master=False):
    parent = doc = PSDImage.open(path)
    assert parent.version == (2 if path.suffix == ".psb" else 1), path
    assert parent.size == (660, 300) and parent.depth == row["depth"]
    assert parent.color_mode.name == row["mode"].upper()
    wrapped = parent.depth == 32 and not master
    if wrapped:
        assert doc[0].kind == "smartobject" and doc[1].kind == "pixel"
        child = PSDImage.open(BytesIO(doc[0].smart_object.data))
        assert len(child) == 2 and not child[0].visible and child[1].visible
        doc = PSDImage.open(BytesIO(child[0].smart_object.data))
        assert doc.size == parent.size and doc.depth == 32
    layer = doc[1]
    assert layer.kind == "gradientmap" and layer.name == "Ramp", path
    g = layer._data
    assert g.method == b"Gcls" and len(g.color_stops) == 3
    records = g.color_stops
    assert all(s.mode == {"CMYK": 2, "Lab": 7, "RGB": 0}[row["mode"]] for s in records)
    if row["mode"] == "RGB":
        icc = doc.image_resources.get_data(1039)
        assert icc[36:40] == b"acsp" and icc[16:20] == b"RGB "
    return parent, records


def pixels(d):
    n = 4 if d.color_mode.name == "CMYK" else 3
    planes = d._record.image_data.get_data(d._record.header)
    raw = np.frombuffer(
        b"".join(planes[:n]), dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth]
    )
    assert np.isfinite(raw).all()
    return raw.astype(float) * {8: 1, 16: 1 / 257, 32: 255}[d.depth]


def swatch(mode, c):
    if mode == "CMYK":
        return tuple(65535 - (round(100 * c[k]) * 65535 // 10000) for k in "cmyk")
    if mode == "Lab":
        return tuple(round(100 * c[k]) % 65536 for k in "lab") + (0,)

    def word(v):
        v *= 257
        return v + (v % 2) if v <= 32768 else v - (1 - v % 2)

    return tuple(word(v) for v in bytes.fromhex(c[1:])) + (0,)


def returned(mode, words):
    if mode != "CMYK":
        return words
    return tuple(((n * 10000 // 65535) * 65535 + 5000) // 10000 for n in words)


def coordinates(stops, edited):
    assert [(s.location, s.midpoint) for s in stops] == (
        [(2048, 50), (3072, 37), (4096, 50)]
        if edited
        else [(0, 50), (2048, 50), (4096, 50)]
    )
    return [tuple(s.color) for s in stops]


def run(root, browser):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len({r["label"] for r in rows}) == len(rows) == 7
    count = matches = web = 0
    peak = {}
    for row in rows:
        mode, label, file, depth = [row[k] for k in ["mode", "label", "file", "depth"]]

        def pair(folder, original, edited):
            nonlocal matches, count
            p, start = read(folder / "input" / file, row)
            q, end = read(folder / "returned" / (row["name"] + ".psd"), row)
            assert coordinates(start, edited) == original, (label, original)
            expected = [returned(mode, words) for words in original]
            assert coordinates(end, edited) == expected, (file, folder, expected)
            if depth == 32:
                assert p[0].smart_object.data == q[0].smart_object.data
            error = np.abs(pixels(p) - pixels(q))
            e = float(error.max())
            assert e <= {8: 0, 16: 0.02, 32: 0.0001}[depth], (file, e)
            peak[depth] = max(peak.get(depth, 0), e)
            count += 1
            matches += int(error.size)
            return expected

        original = [swatch(mode, c) for c in row["swatches"]]
        host = pair(root, original, False)
        if mode == "CMYK":
            changed = swatch(mode, {**row["swatches"][0], "k": 17.36})
        elif mode == "Lab":
            changed = swatch(mode, {**row["swatches"][0], "a": -89.31})
        else:
            # #af5248 sRGB expressed in the tagged Display P3 working
            # space. The HDR editor uses gamma 2.2 for its UI controls.
            changed = swatch("RGB", "#a2584d" if depth == 32 else "#a3574c")
        revised = [host[1], changed, host[2]]
        direct = [original[1], changed, original[2]]
        normal = pair(root / "edited", revised, True)
        if mode == "CMYK":
            aligned = pair(root / "aligned", direct, True)
            assert aligned == [host[1], returned(mode, changed), host[2]]
            assert (
                sum(i != j for a, b in zip(aligned, normal) for i, j in zip(a, b)) == 3
            )
        if browser:
            _, g = read(root / file.replace("edge-map-ink-", "browser-"), row, True)
            assert coordinates(g, True) == direct, label
            web += 1
            if mode == "CMYK":
                for key, ext, ref in [
                    ("aligned", ".psb", original),
                    ("original", ".psd", host),
                ]:
                    _, g = read(root / ("browser-" + key + "-" + label + ext), row)
                    assert coordinates(g, False) == ref
                    web += 1
    assert count == 16 and (not browser or web == 11)
    print(
        json.dumps(
            dict(nativeSaves=count, compositeSamples=matches, peak=peak, browser=web)
        )
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("root", type=Path)
    p.add_argument("--browser", action="store_true")
    o = p.parse_args()
    run(o.root, o.browser)
