"""Independent OpenEXR, OpenCV and psd-tools readback for light-fixture.js."""
from pathlib import Path
import argparse
import struct
import zlib
import json

import cv2
import numpy as np
import OpenEXR
from psd_tools import PSDImage


parser = argparse.ArgumentParser()
parser.add_argument('--web', action='store_true')
parser.add_argument('--dir', type=Path, default=Path('output/playwright'))
parser.add_argument('--mac', type=Path)
args = parser.parse_args()


def path(name):
    return args.dir / ('light-' + name)


def read(name):
    return OpenEXR.File(str(path(name)), separate_channels=True)


def rgba(image, part=0):
    return np.stack([image.channels(part)[n].pixels for n in 'RGBA'], axis=-1)


def master(filename, extra):
    doc = PSDImage.open(filename)
    assert doc.depth == 32 and doc.size == (185, 103)
    assert len(doc) == 4 + extra
    assert [l.visible for l in doc[:4]] == [False, False, False, True]
    raw = doc.image_resources.get_data(4992)
    assert raw.startswith(b'PsHF\0PhotoSuper\0')
    version, n, checksum = struct.unpack('>III', raw[16:28])
    assert version == 1 and zlib.crc32(raw[28:]) == checksum
    assert json.loads(raw[28:28+n])['embed']
    assert raw[28+n:] == path('scene.exr').read_bytes()
    np.testing.assert_array_equal(doc[3].numpy('color'), frame[:, :, :3])
    np.testing.assert_array_equal(doc[3].numpy('shape')[:, :, 0], frame[:, :, 3])
    np.testing.assert_array_equal(doc[1].numpy('color')[:, :, 1], source.channels()['Z'].pixels)
    if extra:
        np.testing.assert_array_equal(doc[-1].numpy('color')[0, 0], [2.75, .25, -.125])
    return doc


source = read('scene.exr')
assert len(source.parts) == 2
frame = np.fromfile(path('frame.raw'), '<f4').reshape(103, 185, 4)
base = rgba(source)
np.testing.assert_array_equal(base[:, :, :3], frame[:, :, :3] * frame[:, :, 3:])
np.testing.assert_array_equal(base[:, :, 3], frame[:, :, 3])
assert frame[:, :, :3].min() < 0 and frame[:, :, :3].max() > 32
assert path('scene.exr').read_bytes() == path('original.exr').read_bytes()
master(path('retouched.psd'), 1)
separate = PSDImage.open(path('opacity.psd'))
alpha = np.frombuffer(separate._record.image_data.get_data(separate._record.header)[3], '>f4')
np.testing.assert_array_equal(alpha, frame[:, :, 3].ravel())
out = read('update.exr')
assert len(out.parts) == len(source.parts)
checked = changes = 0
for i in range(len(out.parts)):
    assert out.channels(i).keys() == source.channels(i).keys()
    for name, c in out.channels(i).items():
        original = source.channels(i)[name].pixels
        diff = original != c.pixels
        checked += diff.size
        if np.any(diff):
            assert i == 0 and name in 'RGB'
            assert np.count_nonzero(diff) == 1 and diff[15, 37]
            changes += 1
assert changes == 3
np.testing.assert_array_equal(rgba(out)[15, 37], [2.75, .25, -.125, 1])
assert out.channels()['ID'].pixels.ravel()[7] == 0xfafafaff
print('Selective patch verified', checked, 'samples, changes', changes)

samples = total = 0
for compression in ['none', 'rle', 'zips', 'zip', 'piz', 'pxr24', 'b44', 'b44a', 'dwaa', 'dwab']:
    for precision in ['float', 'half']:
        for tile in ['scan', '32']:
            stem = '-'.join([precision, compression, tile])
            with read(stem + '.exr') as d:
                h = d.header()
                assert tuple(h['dataWindow'][0]) == (-21, -7)
                assert h['compression'].value == ['none', 'rle', 'zips', 'zip', 'piz', 'pxr24', 'b44', 'b44a', 'dwaa', 'dwab'].index(compression)
                assert ('tiles' in h) == (tile == '32')
                pixels = rgba(d)
                stored = np.fromfile(path(stem + '.raw'), '<f4').reshape(pixels.shape)
                # Reference DWA uses architecture-specific floating point.
                if compression.startswith('dwa'):
                    np.testing.assert_allclose(pixels, stored, rtol=.003, atol=.000002)
                else:
                    np.testing.assert_array_equal(pixels, stored)
                if compression in ['none', 'rle', 'zips', 'zip', 'piz']:
                    np.testing.assert_array_equal(pixels, base.astype(pixels.dtype))
                samples += pixels.size
                total += 1
for mode in ['layers', 'multipart']:
    for tile in ['scan', '32']:
        with read(mode+'-'+tile+'.exr') as d:
            assert sum(len(p.channels) for p in d.parts) == 20
            assert len(d.parts) == (5 if mode == 'multipart' else 1)
            np.testing.assert_array_equal(rgba(d), base)
            total += 1
print('EXR official readback', total, 'files, compared', samples, 'samples')

for name in ['big', 'little']:
    image = cv2.imread(str(path(name+'.pfm')), cv2.IMREAD_UNCHANGED)
    np.testing.assert_array_equal(image[:, :, ::-1], frame[:, :, :3])
image = cv2.imread(str(path('scene.hdr')), cv2.IMREAD_UNCHANGED)[:, :, ::-1]
expect = np.maximum(frame[:, :, :3], 0)
assert np.all(np.max(abs(image-expect), axis=2) <= np.max(expect, axis=2)/128)
print('OpenCV RGBE and both PFM byte orders verified')
if args.web:
    master(path('web.psd'), 0)
    assert path('web-update.exr').read_bytes() == path('scene.exr').read_bytes()
    with read('web-new.exr') as d:
        assert len(d.parts) == 5
        np.testing.assert_array_equal(rgba(d), base)
    web = cv2.imread(str(path('web.pfm')), cv2.IMREAD_UNCHANGED)
    np.testing.assert_array_equal(web[:, :, ::-1], frame[:, :, :3])
    print('Browser import, save, patch and export verified')
if args.mac:
    master(args.mac, 0)
    print('macOS import and save verified')
