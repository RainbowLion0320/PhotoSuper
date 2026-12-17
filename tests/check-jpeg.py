"""Check process samples, clipping paths, ICC, and Adobe returns independently."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageCms
import pikepdf
import pypdfium2 as pdfium
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)


def psd(path):
    return PSDImage.open(path, encoding="gbk")


def planes(path):
    d = psd(path)
    assert d.depth in (1, 8)

    def channel(x):
        a = np.frombuffer(x, np.uint8)
        if d.depth == 1 and a.size != d.height * d.width:
            return np.unpackbits(a.reshape(d.height, -1), axis=1)[:, : d.width]
        return a.reshape(d.height, d.width)

    return np.stack(
        [channel(x) for x in d._record.image_data.get_data(d._record.header)], axis=-1
    ).astype("i4")


def jpeg(path):
    im = Image.open(path)
    a = np.asarray(im).astype("i4")
    return (255 - a if im.mode == "CMYK" else a).reshape(im.height, im.width, -1)


def path_check(path):
    r = psd(path).image_resources
    assert [r[i].name for i in [2000, 2001]] == ["裁切", "产品"]
    assert str(r.get_data(2999)).strip("'").encode("macroman").decode("gbk") == "裁切"
    assert 1025 in r
    assert r.get_data(1005).horizontal == 300 * 65536


def browser():
    root = Path("output/playwright")
    src = jpeg(root / "jpeg-print.jpg")
    rotated = planes(root / "jpeg-oriented.psd")
    changed = planes(root / "jpeg-cmyk.psd")
    out = Image.open(root / "jpeg-cmyk.jpg")
    assert out.mode == "CMYK" and out.size == (144, 84)
    assert out.info["progressive"]
    assert out.info["icc_profile"] == psd(
        root / "jpeg-cmyk.psd"
    ).image_resources.get_data(1039)
    assert not out.getexif() and "xmp" not in out.info
    path_check(root / "jpeg-cmyk.psd")
    path_check(root / "jpeg-oriented.psd")
    avg = src.reshape(84, 2, 144, 2, 4).mean(axis=(1, 3))
    assert np.abs(avg - changed).mean() < 1.1
    assert np.abs(np.rot90(src, -1) - rotated).max() <= 2
    assert np.abs(changed - jpeg(root / "jpeg-cmyk.jpg")).max() <= 2
    with Image.open(root / "jpeg-press.tif") as tiff:
        assert tiff.mode == "CMYK" and tiff.tag_v2[259] == 7
        assert 37724 in tiff.tag_v2 and 324 in tiff.tag_v2
        assert tiff.info["icc_profile"] == out.info["icc_profile"]
        delta = np.abs(255 - np.asarray(tiff).astype("i4") - changed)
        assert delta.mean() < 1.1 and delta.max() < 15
    web = Image.open(root / "jpeg-web.jpg")
    assert web.mode == "RGB" and web.layer[0][1:3] == (2, 2)
    assert web.info["icc_profile"] != out.info["icc_profile"]
    print("Browser JPEG, EXIF, CMYK, ICC and paths", rotated.size, changed.size)


def check_pdf(root, k):
    name = root / "edited" / (k + "-page.pdf")
    src = Image.open(root / "edited" / (k + "-base.jpg"))
    with pikepdf.open(name) as book:
        page = book.pages[0]
        display = page.Resources.XObject.Im0
        native = page.PieceInfo.AdobePhotoshop.Private.CompositeImage
        assert display.Filter == "/DCTDecode" and native.Filter == "/FlateDecode"
        assert native.ColorSpace[1].read_bytes() == src.info["icc_profile"]
        assert display.ColorSpace[1].read_bytes() == src.info["icc_profile"]
        if k == "cmyk":
            assert list(display.Decode) == [1, 0] * 4
        assert np.array_equal(
            jpeg(BytesIO(display.read_raw_bytes())),
            jpeg(root / "edited" / (k + "-base.jpg")),
        )
    reference = ImageCms.profileToProfile(
        src,
        ImageCms.ImageCmsProfile(BytesIO(src.info["icc_profile"])),
        ImageCms.createProfile("sRGB"),
        outputMode="RGB",
    )
    doc = pdfium.PdfDocument(name)
    p = doc[0]
    visible = p.render(scale=src.width / p.get_size()[0]).to_pil().convert("RGB")
    assert visible.size == src.size
    mae = np.abs(np.asarray(visible).astype("i4") - np.asarray(reference)).mean()
    doc.close()
    assert mae < 2, (k, mae)
    return round(float(mae), 6)


def native(root):
    stats = []
    profiles = 0
    for f in sorted((root / "verified").glob("*.psd")):
        key = f.stem.removesuffix("-read")
        k, kind = key.split("-")
        inbound = f.stem.endswith("-read")
        r = root / ("authored" if inbound else "returned") / (key + ".psd")
        a, b = planes(f), planes(r)
        assert a.shape == b.shape and psd(f).color_mode == psd(r).color_mode
        delta = np.abs(a - b)
        lossy = kind in ("base", "progressive", "photo", "scaled")
        assert delta.max() <= (2 if lossy else 0), (key, delta.max())
        assert delta.mean() < 0.005
        if kind in ("base", "progressive", "scaled"):
            jpg = root / ("authored" if inbound else "edited") / (key + ".jpg")
            other = jpeg(jpg)
            assert np.abs(a - other).max() <= 4
            if k == "cmyk":
                path_check(f)
        if not inbound and k in ("cmyk", "rgb", "gray"):
            source = Image.open(root / "authored" / (k + "-base.jpg")).info[
                "icc_profile"
            ]
            assert source and source == psd(r).image_resources.get_data(1039), key
            profiles += 1
        if kind == "source":
            assert psd(r)[0].name == "Edited in Photoshop"
            initial = planes(root / "verified" / (k + "-base-read.psd"))
            initial[12:32, 8:24, 3 if k == "cmyk" else 0] ^= 255
            assert np.array_equal(initial, b)
        stats.append(
            dict(
                file=f.stem,
                samples=a.size,
                identical=int((delta == 0).sum()),
                peak=int(delta.max()),
                mae=round(float(delta.mean()), 7),
            )
        )
    assert len(stats) == 46 and profiles == 27
    pdf = {key: check_pdf(root, key) for key in ["cmyk", "rgb", "gray"]}
    result = dict(
        pairs=len(stats),
        profiles=profiles,
        samples=sum(o["samples"] for o in stats),
        identical=sum(o["identical"] for o in stats),
        peak=max(o["peak"] for o in stats),
        pdfium=pdf,
    )
    print(json.dumps(result))
    (root / "verified.json").write_text(
        json.dumps({**result, "files": stats}, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path, nargs="?")
    args = parser.parse_args()
    if args.root:
        native(args.root)
    else:
        browser()
