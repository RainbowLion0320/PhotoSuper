"""Compare Photoshop marquees to PhotoSuper channels, raster alpha and browser layers."""

import json
import sys
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Resource


def read(path, row):
    doc = PSDImage.open(path)
    assert doc.size == (362, 249) and doc.depth == row["depth"]
    assert doc.color_mode.name == row["mode"].upper()
    names = doc.image_resources.get_data(
        Resource.ALPHA_NAMES_UNICODE
    ) or doc.image_resources.get_data(Resource.ALPHA_NAMES_PASCAL)
    names = [k.rstrip("\x00") for k in names]
    assert len(names) == len(set(names))
    data = doc._record.image_data.get_data(doc._record.header)
    dt = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]

    def samples(raw, w, h):
        return np.frombuffer(raw, dtype=dt).reshape(h, w).astype(float)

    masks = dict(zip(names, [samples(b, *doc.size) for b in data[-len(names) :]]))
    layers = []
    for layer in doc:
        assert layer.kind == "pixel" and layer.visible
        p = {
            c.id: samples(b.get_data(*layer.size, doc.depth, doc.version), *layer.size)
            for c, b in zip(layer._record.channel_info, layer._channels)
        }
        arr = np.stack([p[i] for i in range(-1, len(row["channels"]))])
        assert np.isfinite(arr).all()
        layers.append((layer.name, layer.bbox, arr))
    return masks, layers


def match(left, right, limit):
    assert len(left) == len(right)
    n = 0
    peak = 0
    for (name, bounds, a), (label, ext, b) in zip(left, right):
        assert (label, ext) == (name, bounds), (label, ext, name, bounds)
        peak = max(peak, float(abs(a - b).max()))
        assert peak <= limit, (label, peak)
        n += a.size
    return n, peak


def color(data, expected):
    assert np.all(data[1:, data[0] > 0] == np.array(expected)[:, None])


def alpha(shape, box):
    left, top, right, bottom = box
    full = np.zeros((249, 362))
    x0, y0, x1, y1 = max(0, left), max(0, top), min(362, right), min(249, bottom)
    full[y0:y1, x0:x1] = shape[y0 - top : y1 - top, x0 - left : x1 - left]
    return full


root = Path(sys.argv[1])
rows = json.loads((root / "input" / "cases.json").read_text("utf-8"))
assert len({r["name"] for r in rows}) == 10
stats = dict(
    files=0,
    adobeMasks=0,
    coveragePixels=0,
    layerValues=0,
    untouched=0,
    browser=0,
    peaks={8: 0, 16: 0, 32: 0},
)
for r in rows:
    f = r["file"]
    d = r["depth"]
    units = {8: 255, 16: 65535, 32: 1}[d]
    limit = int(d == 16)

    def byte(a):
        return np.rint(a * 255 / units).astype(np.uint8)

    sent, layers = read(root / "input" / f, r)
    back, returned = read(root / "returned" / (r["name"] + ".psd"), r)
    assert len(layers) == 8 and len(sent) == 6 and len(back) == 12
    for spec, (label, box, plane) in zip(r["specs"], layers[1:7]):
        name, x, y, w, h, aa = spec
        assert box == (x, y, x + w, y + h) and label == name
        color(plane, r["channels"])
        expected = byte(sent[name])
        native = byte(back["PS_" + name])
        assert np.array_equal(expected, native), (f, name)
        assert np.array_equal(expected, byte(alpha(plane[0], box))), (f, label)
        assert np.max(abs(back[name] - sent[name])) <= limit
        assert bool(((expected > 0) & (expected < 255)).any()) == aa
        stats["adobeMasks"] += 1
        stats["coveragePixels"] += native.size
    assert layers[7][0] == "Swatch" and np.all(layers[7][2][0] == units)
    color(layers[7][2], r["channels"])
    again, edited = read(root / "edited" / "input" / f, r)
    final, host = read(root / "edited" / "returned" / (r["name"] + ".psd"), r)
    assert len(edited) == 9 and edited[-1][0] == "Repeat"
    assert edited[-1][1] == (199, 94, 388, 267)
    assert set(again) == set(back) | {"Copied"} and set(again) == set(final)
    assert np.array_equal(byte(again["Copied"]), byte(sent["Smooth"]))
    for key in back:
        assert np.array_equal(again[key], back[key]), (f, key)
    for key in again:
        assert np.max(abs(final[key] - again[key])) <= limit, (f, key)
    fixed, _ = match(returned, edited[:-1], 0)
    color(edited[-1][2], returned[7][2][1:, 20, 4])
    stats["untouched"] += fixed
    for a, b in [(layers, returned), (edited, host)]:
        n, peak = match(a, b, limit)
        stats["peaks"][d] = max(stats["peaks"][d], peak)
        stats["layerValues"] += n
        stats["files"] += 1
    browser = root / f.replace("edge-ellipse-", "browser-")
    if "--browser" in sys.argv and browser.exists():
        other, browse = read(browser, r)
        assert len(browse) == 11 and set(other) == set(sent)
        match(layers, browse[:8], 0)
        for key in sent:
            assert np.array_equal(other[key], sent[key])
        assert browse[8][1] == (15, 18, 102, 69) and np.all(browse[8][2][0] == units)
        color(browse[8][2], r["channels"])
        for i, j in [(9, 2), (10, 4)]:
            assert browse[i][1] == layers[j][1] and np.array_equal(
                browse[i][2], layers[j][2]
            ), (f, i)
        stats["browser"] += 1
if "--browser" in sys.argv:
    assert stats["browser"] == 7
print(json.dumps(stats))
