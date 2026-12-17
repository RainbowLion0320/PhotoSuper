"""Third-party parser and binary checks for duotone-roundtrip.js and GUI saves."""
import json
import logging
from pathlib import Path
import struct
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def samples(d):
    planes = d._record.image_data.get_data(d._record.header)
    assert d.channels == len(planes)
    return planes


def ink_records(doc):
    assert doc.color_mode == 8 and doc.depth == 8
    record = doc._record.color_mode_data.value
    assert len(record) == 524
    version, count = struct.unpack_from('>HH', record)
    assert version == 1 and count in (1, 2, 3, 4)
    alternate = doc.image_resources.get_data(1066)
    assert struct.unpack_from('>HH', alternate) == (1, count)
    offset = 4 + count * 10
    assert struct.unpack_from('>H', alternate, offset) == (256,)
    assert len(alternate) == offset + 2 + 256 * 3
    inks = []
    for i in range(count):
        name, = struct.unpack_from('64p', record, 44 + i * 64)
        curve = struct.unpack_from('>13h', record, 300 + 28 * i)
        assert 0 <= curve[0] <= 1000 and 0 <= curve[-1] <= 1000
        assert all(-1 <= k <= 1000 for k in curve)
        inks.append((name.decode('mac_roman'), [n / 10 if n >= 0 else None for n in curve]))
    return record, inks


def verify(row, root):
    assert row.get('ok'), row.get('error')
    key, ext = row['key'], row['ext']
    assert key.isalnum() and ext in ('.psd', '.psb')
    src = PSDImage.open(row['file'])
    doc, updated, multi = [PSDImage.open(root / (key + '-' + tag + ext))
                           for tag in ('duo', 'curve', 'multi')]
    for p in (doc, updated, multi):
        assert p.size == src.size and p.version == src.version
    base, inks = ink_records(doc)
    if row.get('native'):
        assert base == src._record.color_mode_data.value
    assert inks == [(v['name'], v['curve']) for v in row['inks']]
    change, _ = ink_records(updated)
    assert change == base[:312] + struct.pack('>h', 485) + base[314:]
    assert updated._record.image_data.tobytes() == doc._record.image_data.tobytes()
    assert updated._record.layer_and_mask_information.tobytes() == doc._record.layer_and_mask_information.tobytes()
    assert doc.channels == 1 + row['extra']
    gray = np.frombuffer(samples(doc)[0], dtype='u1')
    assert gray.size == src.width * src.height
    assert multi.color_mode == 7 and multi.depth == 16
    assert multi.channels == len(inks) + row['extra']
    planes = samples(multi)
    names = multi.image_resources.get_data(1045)
    assert [str(x).rstrip('\x00') for x in names[:len(inks)]] == [k[0] for k in inks]
    for i, (name, curve) in enumerate(inks):
        actual = np.frombuffer(planes[i], dtype='>u2')
        assert actual.size == gray.size
        assert (actual[gray == 255] == round(65535 * (1 - curve[0] / 100))).all()
        assert (abs(actual[gray == 0].astype(float) - 65535 * (1 - curve[-1] / 100)) < 0.501).all()
    for i in range(1, row['extra'] + 1):
        expected = np.frombuffer(samples(doc)[-i], dtype='u1').astype('u2') * 257
        assert np.array_equal(expected, np.frombuffer(planes[-i], dtype='>u2'))
    return {'inks': len(inks), 'extra': row['extra'], 'samples': int(gray.size),
            'native': int(bool(row.get('native')))}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = {'ok': True, **verify(row, root)}
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': row['file'], **result}))
