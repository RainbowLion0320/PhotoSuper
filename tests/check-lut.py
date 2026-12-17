"""Independent PSD, OpenColorIO and system Little CMS readback of lut-fixture.js."""
import argparse
from hashlib import md5
import ctypes as ct
import ctypes.util
import json
import tempfile
import zipfile
from pathlib import Path

import numpy as np
import PyOpenColorIO as ocio
from psd_tools import PSDImage

parser = argparse.ArgumentParser()
parser.add_argument("--dir", type=Path, default=Path("output/playwright"))
parser.add_argument("--web", action="store_true")
args = parser.parse_args()
cms = ct.CDLL(ct.util.find_library("lcms2"))
ptr, uint = ct.c_void_p, ct.c_uint


def link(symbol, result, *types):
    fn = getattr(cms, symbol)
    fn.argtypes, fn.restype = types, result
    return fn


open_icc = link("cmsOpenProfileFromMem", ptr, ptr, uint)
lab_icc = link("cmsCreateLab4Profile", ptr, ptr)
close_icc = link("cmsCloseProfile", ct.c_int, ptr)
transform = link("cmsCreateTransform", ptr, ptr, uint, ptr, uint, uint, uint)
multiprofile = link("cmsCreateMultiprofileTransform", ptr, ptr, uint, uint, uint, uint, uint)
apply = link("cmsDoTransform", None, ptr, ptr, ptr, uint)
delete = link("cmsDeleteTransform", None, ptr)
rng = np.random.default_rng(1777)
samples = 0
files = 0
metrics = {}


def path(name):
    return args.dir / ("lut-" + name)


def check(actual, expected, label, tolerance):
    global samples
    assert actual.shape == expected.shape
    delta = float(np.max(np.abs(actual - expected)))
    assert delta < tolerance, (label, delta, tolerance)
    metrics[label] = max(delta, metrics.get(label, 0))
    samples += int(actual.size)


def lookup(name):
    global files
    d = PSDImage.open(path(name + ".psd"))
    files += 1
    assert d[-1].kind == "colorlookup"
    return d[-1]._data


def pipeline(data, mode, points):
    count = points.shape[1]
    format_code = {"Grayscale": 3, "RGB": 4, "CMYK": 6, "Lab": 10}[mode]
    packed = (1 << 22) | (format_code << 16) | (count << 3) | 4
    if data[8] == 4 and any(data[84:100]):
        body = bytearray(data[:int.from_bytes(data[:4], "big")])
        for lo, hi in [(84, 100), (44, 48), (64, 68)]:
            body[lo:hi] = bytes(hi - lo)
        assert md5(body).digest() == data[84:100]
    icc = open_icc(data, len(data))
    assert icc
    lab = None
    if mode == "Lab":
        lab = lab_icc(None)
        chain = (ptr * 3)(lab, icc, lab)
        engine = multiprofile(chain, 3, packed, packed, 1, 0x100)
    else:
        engine = transform(icc, packed, None, packed, 1, 0x100)
    assert engine
    try:
        output = np.zeros_like(points)
        apply(engine, points.ctypes.data, output.ctypes.data, len(points))
        return output
    finally:
        delete(engine)
        close_icc(icc)
        if lab:
            close_icc(lab)


def ocio_read(file, values):
    lut = ocio.FileTransform(src=str(file.resolve()), interpolation=ocio.INTERP_LINEAR)
    engine = ocio.Config.CreateRaw().getProcessor(lut).getDefaultCPUProcessor()
    output = values.copy()
    engine.applyRGB(output)
    return output


def asymmetric(v):
    return np.stack([0.125 + v[:, 1] * .75, .25 + v[:, 0] * .5, .875 - v[:, 2] * .75], axis=-1)


pixels = rng.random((4096, 3), dtype=np.float32)
for ext in ["cube", "3dl", "look", "csp", "spi3d", "icc"]:
    f = path("channels." + ext)
    data = f.read_bytes()
    result = pipeline(data, "RGB", pixels) if ext == "icc" else ocio_read(f, pixels)
    check(result, asymmetric(pixels), "input " + ext, .00014)
    for edit in [False, True]:
        record = lookup(ext + ("-edit" if edit else ""))
        assert record[b"Dthr"].value == edit
        if ext == "icc":
            assert data == record[b"profile"].value
            assert record[b"lookupType"].enum == b"deviceLinkProfile"
            continue
        check(pipeline(record[b"profile"].value, "RGB", pixels), asymmetric(pixels), "PSD cache", .00017)
        fmt = ext if ext in ("3dl", "cube", "look") else "cube"
        assert record[b"LUTFormat"].enum.decode() == "LUTFormat" + fmt.upper()
        assert record[b"lookupType"].enum == b"3DLUT"
        table = record[b"LUT3DFileData"].value
        if fmt == "cube":
            assert record[b"tableOrder"].enum == b"bgrOrder"
            assert record[b"dataOrder"].enum == b"rgbOrder"
        if fmt == ext:
            assert table == data
        else:
            with tempfile.TemporaryDirectory() as temp:
                out = Path(temp) / "copy.cube"
                out.write_bytes(table)
                check(ocio_read(out, pixels), asymmetric(pixels), "converted", .00001)

for mode, c in [("RGB", 3), ("Grayscale", 1), ("CMYK", 4), ("Lab", 3)]:
    for depth in [8, 16]:
        name = mode + str(depth)
        data = path(name + ".icc").read_bytes()
        record = lookup(name)
        assert record[b"profile"].value == data
        assert data[12:16] == (b"abst" if mode == "Lab" else b"link")
        p = rng.uniform(.1, .9, (4096, c)).astype(np.float32)
        if mode == "Lab":
            p[:, 0] *= 100
            p[:, 1:] = p[:, 1:] * 255 - 128
            expected = -p
            expected[:, 0] += 100
            if depth == 8:
                expected[:, 1:] -= 1
            bound = .008
        elif mode == "CMYK":
            p *= 100
            expected = 100 - p
            bound = .004
        else:
            expected, bound = 1 - p, .00003
        check(pipeline(data, mode, p), expected, name, bound)

if args.web:
    record = lookup("web")
    assert record[b"tableOrder"].enum == b"rgbOrder"
    assert record[b"dataOrder"].enum == b"bgrOrder"
    assert record[b"LUT3DFileData"].value == path("web-raw.cube").read_bytes() == path("channels.cube").read_bytes()
    changed = asymmetric(pixels[:, ::-1])[:, ::-1]
    check(pipeline(record[b"profile"].value, "RGB", pixels), changed, "web cache", .00004)
    expected = pixels + (changed - pixels) * (179 / 255)
    with tempfile.TemporaryDirectory() as temp, zipfile.ZipFile(path("web.zip")) as archive:
        for ext in ("3dl", "cube", "icc"):
            file = Path(temp) / ("grade." + ext)
            data = archive.read(file.name)
            file.write_bytes(data)
            output = pipeline(data, "RGB", pixels) if ext == "icc" else ocio_read(file, pixels)
            check(output, expected, "web " + ext, .00014)

print(json.dumps({"documents": files, "samples": samples, "max": metrics}))
