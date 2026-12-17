"""Independent raw reads for two-layer synthetic Photoshop adjustments."""

import logging
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.CRITICAL)


def read_plates(path, row):
    doc = PSDImage.open(path)
    assert len(doc) == 2 and doc[1].visible and doc[0].visible, path
    assert (
        doc.depth == row["depth"] and doc.color_mode.name.lower() == row["mode"].lower()
    ), path
    assert doc.version == (2 if path.suffix == ".psb" else 1), path
    n = {"Grayscale": 1, "RGB": 3, "CMYK": 4, "Lab": 3}[row["mode"]]
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    raw = doc._record.image_data.get_data(doc._record.header)
    image = np.stack([np.frombuffer(v, dtype) for v in raw[:n]])
    layer = doc[0]
    channels = {k.id: c for k, c in zip(layer._record.channel_info, layer._channels)}
    values = np.stack(
        [
            np.frombuffer(
                channels[j].get_data(doc.width, doc.height, doc.depth, doc.version),
                dtype,
            )
            for j in range(n)
        ]
    )
    assert values.shape == image.shape == (n, doc.width * doc.height)
    assert np.isfinite(image).all() and np.isfinite(values).all(), path
    return doc, image, values


def pair(root, row, check):
    src = root / "input" / row["file"]
    dst = root / "returned" / src.with_suffix(".psd").name
    a, u, x = read_plates(src, row)
    b, v, y = read_plates(dst, row)
    check(a[1], row)
    check(b[1], row)
    assert np.array_equal(x, y), src
    profile = a.image_resources.get_data(1039)
    if row.get("profile", "none") != "none":
        assert profile, src
    if profile:
        assert b.image_resources.get_data(1039) == profile, src
    return u, v


def measure(u, v, depth):
    return np.abs(u.astype(float) - v.astype(float)) * (
        255 / {8: 255, 16: 65535, 32: 1}[depth]
    )


class Errors:
    def __init__(self):
        self.stats = {}

    def add(self, row, e, limit):
        assert np.max(e) <= limit, (row["file"], np.max(e))
        m = self.stats.setdefault(
            row["depth"], dict(cases=0, samples=0, changed=0, total=0, peak=0)
        )
        m["cases"] += 1
        m["samples"] += e.size
        m["changed"] += int(np.count_nonzero(e))
        m["total"] += float(e.sum())
        m["peak"] = max(m["peak"], float(e.max()))

    def result(self):
        return {
            k: dict(
                cases=m["cases"],
                samples=m["samples"],
                changed=m["changed"],
                mean=m["total"] / m["samples"],
                peak=m["peak"],
            )
            for k, m in self.stats.items()
        }
