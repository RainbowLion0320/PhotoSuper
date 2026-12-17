"""Independent full-depth checks of the action output and Photoshop returns."""

from pathlib import Path
from psd_tools import PSDImage
import numpy as np
import json
import sys

root = Path(sys.argv[1])
report = []
cases = json.loads((root / "cases.json").read_bytes())
assert len(cases) == 6


def samples(doc, channel, width, height):
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    raw = channel.get_data(width, height, doc.depth, doc.version)
    return np.frombuffer(raw, dtype).reshape(height, width)


def read(doc, mode):
    layer = doc[0]
    assert doc.size == (432, 336) and len(doc) == 1 and doc.color_mode.name == "RGB"
    assert doc.version == (2 if mode.endswith(".psb") else 1)
    assert doc.image_resources.get_data(1045)[-1].rstrip("\0") == "轮廓"
    m = layer.mask
    mx = {8: 255, 16: 65535, 32: 1}[doc.depth]
    ids = [int(r.id) for r in layer._record.channel_info]
    a = np.full(
        (doc.height, doc.width), m.background_color * mx / 255, dtype=np.float64
    )
    x, y, r, b = m.bbox
    a[y:b, x:r] = samples(doc, layer._channels[ids.index(-2)], m.width, m.height)
    q = doc._record.image_data.get_data(doc._record.header)[-1]
    extra = np.frombuffer(q, {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]).reshape(
        a.shape
    )
    return a, extra, mx


for item in cases:
    file = item["file"]
    source = PSDImage.open(root / file)
    edited = PSDImage.open(root / "edited" / file)
    assert source.depth == edited.depth == item["depth"]
    for c in [0, 1, 2]:

        def plane(d):
            layer = d[0]
            i = [int(r.id) for r in layer._record.channel_info].index(c)
            return samples(d, layer._channels[i], layer.width, layer.height)

        np.testing.assert_array_equal(plane(source), plane(edited))
    a, alpha, mx = read(edited, file)
    np.testing.assert_array_equal(a, alpha)
    yy, xx = np.indices(a.shape)
    ideal = (xx + 0.5 - item["x"]) ** 2 + (yy + 0.5 - 162) ** 2 < 116**2
    found = a >= mx / 2
    iou = float((ideal & found).sum() / (ideal | found).sum())
    assert iou > 0.995
    for prefix in ["", "inverted-"]:
        doc = PSDImage.open(root / "returned" / (prefix + file))
        assert doc.depth == source.depth and doc[0].name == "Subject test"
        mask, extra, _ = read(doc, file)
        expected = mx - a if prefix else a
        np.testing.assert_array_equal(extra, alpha)
        if doc.depth == 32:
            expected = expected.astype("f4")
        np.testing.assert_array_equal(mask, expected)
    report.append(dict(file=file, mask_pixels=a.size, iou=iou))
(root / "verified.json").write_text(json.dumps(report, indent=2))
print(
    len(report),
    "files",
    4 * sum(r["mask_pixels"] for r in report),
    "exact returned samples. Minimum IoU",
    min(r["iou"] for r in report),
)
