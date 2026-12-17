"""Read real Photoshop-produced or returned TIFF/PSD pairs without PhotoSuper."""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
from tifffile import TiffFile

TYPES.pop(1074, None)
root = Path(sys.argv[1])
verified, authored, edited, returned = (
    root / folder for folder in ("verified", "authored", "edited", "returned")
)
report = []


def composite(doc):
    assert doc.depth == 8
    count = {1: 1, 3: 3, 4: 4, 9: 3}[doc.color_mode]
    return np.stack(
        [
            np.frombuffer(x, dtype="u1").reshape(doc.height, doc.width)
            for x in doc._record.image_data.get_data(doc._record.header)[:count]
        ],
        axis=-1,
    ).astype("i")


def plane(layer, c):
    raw = layer._channels[[ch.id for ch in layer._record.channel_info].index(c)]
    return np.frombuffer(
        raw.get_data(layer.width, layer.height, 8, 1), dtype="u1"
    ).reshape(layer.height, layer.width)


def check(tiff, ref, sending):
    key = tiff.stem
    layered = "-layers" in key
    lab = key.startswith("lab")
    doc = PSDImage.open(verified / (key + ".psd"))
    actual = PSDImage.open(ref / (key + ".psd"))
    with TiffFile(tiff) as stream:
        page = stream.pages[0]
        assert page.compression == (1 if lab else 7)
        assert page.is_tiled == key.endswith("-tile")
        if not sending and not lab:
            assert 347 in page.tags, "expected shared JPEG tables"
        if sending:
            assert (len(page.dataoffsets) == 1) == key.endswith("-one")
            assert (stream.byteorder == "<") == key.endswith("-one")
        assert (37724 in page.tags) == layered
    assert doc.color_mode == actual.color_mode
    a, b = composite(doc), composite(actual)
    err = abs(a - b)
    peak = int(err.max())
    assert peak <= (1 if layered or a.shape[-1] != 3 else 2), (key, peak)
    assert err.mean() < 0.08, key
    row = dict(
        key=key,
        samples=err.size,
        exact=int(np.sum(err == 0)),
        peak=peak,
        mae=float(err.mean()),
    )
    if sending:
        source = key.rsplit("-", 1)[0]
        old = PSDImage.open(verified / (source + ".psd"))
        new = PSDImage.open(verified / (source + "-edit.psd"))
        before = composite(old)
        target = composite(new)
        region = np.zeros(a.shape[:2], bool)
        region[12:28, 12:28] = True
        assert np.array_equal(np.any(before != target, axis=2), region), key
        with Image.open(tiff) as im:
            print_page = np.asarray(im).reshape(a.shape).astype("i")
            if im.mode == "CMYK":
                print_page = 255 - print_page
        assert abs(print_page - a).max() <= (12 if layered else 4)
        row["printPeak"] = int(abs(print_page - a).max())
        if layered:
            assert doc[-1].name == "Edited in PhotoSuper"
            assert actual[-1].name == "Returned from Photoshop"
            assert len(doc) == len(old) == len(new) == len(actual)
            assert [item.kind for item in old] == [item.kind for item in actual]
            assert np.array_equal(a, target)
            for c in range(a.shape[-1]):
                expected = plane(old[0], c).copy()
                if c == (3 if a.shape[-1] == 4 else 0):
                    expected[region] ^= 255
                for image in (doc, new, actual):
                    assert np.array_equal(plane(image[0], c), expected), (key, c)
            row["verifiedLayerSamples"] = a.size
    report.append(row)


for folder, ref, count in ((authored, authored, 8), (edited, returned, 18)):
    files = sorted(folder.glob("*.tif"))
    assert len(files) == count
    for path in files:
        check(path, ref, ref == returned)
(root / "verified.json").write_text(
    json.dumps(report, indent=2) + "\n", encoding="utf8"
)
print(
    "TIFF pairs",
    len(report),
    "samples",
    sum(x["samples"] for x in report),
    "exact",
    sum(x["exact"] for x in report),
    "peak",
    max(x["peak"] for x in report),
    "edited layer samples",
    sum(x.get("verifiedLayerSamples", 0) for x in report),
)
