"""Read WebKit/Chromium results through psd-tools and decode MSH without PhotoSuper."""
from pathlib import Path
import struct

import numpy as np
from psd_tools import PSDImage

folder = Path("output/playwright")


def read(name):
    return PSDImage.open(folder / (name + '.psd'))


def options(doc):
    info = doc[0].tagged_blocks.get_data(b'SoLd').data
    fx, = info[b'filterFX'][b'filterFXList']
    return fx[b'Fltr']


def mesh(data):
    assert data[:12] == b'\0\0\0\4yfqLhseM'
    assert struct.unpack_from('<13i', data, 12) == (
        2, 180, 115, 0, 1, 0, 0, 460, 720, 0, 0, 460, 720)
    p = 64
    values = np.zeros((115, 180, 2), dtype='f')
    for row in values:
        x = 0
        while x < len(row):
            x += struct.unpack_from('<I', data, p)[0]
            p += 4
            if x == len(row):
                break
            n = struct.unpack_from('<I', data, p)[0]
            p += 4
            assert n > 0 and n + x <= len(row)
            row[x:x + n] = np.frombuffer(data, '<f', n * 2, p).reshape(-1, 2)
            p += 8 * n
            x += n
    assert p == len(data) and np.isfinite(values).all()
    return values


def rgb(doc):
    return np.asarray(doc.topil())[:, :, :3]


a, b, c, d = [read('liquid-' + name) for name in ['smart', 'soft', 'direct', 'again']]
raw = options(a)[b'LqMe'].value
assert raw == (folder / 'liquid.msh').read_bytes()
v = mesh(raw)
assert v.min() < -5 and not v[:30, :20].any()
assert np.array_equal(mesh(options(b)[b'LqMe'].value), v * .5)
assert a[0].smart_object.data == b[0].smart_object.data
assert np.array_equal(rgb(c), rgb(d)) and np.array_equal(rgb(a), rgb(c))
assert np.count_nonzero(rgb(a) != rgb(b)) > 1000
assert np.array_equal(rgb(read('repair-source'))[90:173, 100:123], rgb(a)[90:173, 100:123])

for name, scale, side in [('linked', -24, b'RptE'), ('relinked', 14, b'WrpA')]:
    descriptor = options(read('plate-' + name))
    assert descriptor[b'HrzS'].value == scale and descriptor[b'VrtS'].value == 8
    assert descriptor[b'DspM'].enum == b'StrF' and descriptor[b'UndA'].enum == side
    path = descriptor[b'DspF'].value
    assert path[:4] == b'txtu' and path[12:].decode('utf-16le').rstrip('\0') == 'repair-source.psd'
print('Mesh bytes intact, 20,700 offsets rescaled, smart/direct/repeat identical, two displace records OK.')
