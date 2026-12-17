"""Check old sampling, an ordinary repaint, explicit conversion and optional Photoshop results."""
from pathlib import Path
import json
import logging
import math
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def read(path, row, count):
    d = PSDImage.open(path)
    assert d.size == (131, 97) and d.depth == 8 and len(d) == count, path
    tags = d[1].tagged_blocks
    if row['target'] == 'fill':
        ref = tags.get_data(b'PtFl')
    else:
        ref = next(tags.get_data(k) for k in (b'lfx2', b'lfxs', b'lmfx') if tags.get_data(k))[b'patternFill']
    key = ref[b'Ptrn'][b'Idnt'].value.rstrip(chr(0))
    percent = float(ref[b'Scl '])
    assert [float(ref[b'phase'][k]) for k in (b'Hrzn', b'Vrtc')] == [-5, 3]
    tiles = {p.pattern_id: p.tobytes() for k in (b'Patt', b'Pat2', b'Pat3')
             for p in d.tagged_blocks.get_data(k) or []}
    assert key in tiles
    data = d._record.image_data.get_data(d._record.header)
    rgb = np.frombuffer(b''.join(data[:3]), 'u1').reshape(3, 97, 131)
    return key, percent, tiles, rgb


def verify(root, host):
    rows = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
    assert len(rows) == 12
    assert {(row['target'], row['percent']) for row in rows} == {
        (target, percent) for target in ('fill', 'overlay') for percent in (1, 9, 18, 33, 67, 81)
    }
    for row in rows:
        name = row['file']
        key, scale, tiles, old = read(root / 'old' / name, row, 2)
        assert key == row['patternId'] and scale == row['percent']
        assert row['matched'] >= 64 and row['matched'] >= 0.98 * row['samples']
        pk, ps, pt, paint = read(root / 'paint' / name, row, 3)
        assert (key, scale, tiles) == (pk, ps, pt)
        expected = old.copy()
        expected[:, 24:41, 47:70] = np.array([54, 87, 121])[:, None, None]
        assert np.array_equal(paint, expected), name
        ck, cs, ct, converted = read(root / 'input' / name, row, 2)
        assert ck != key and cs == scale * 2 ** math.ceil(math.log2(100 / scale))
        assert ct[key] == tiles[key] and len(ct) == 2
        assert np.array_equal(converted, old), name
        if host:
            hk, hs, _, saved = read(root / 'returned' / name, row, 2)
            assert (hk, hs) == (ck, cs) and np.array_equal(saved, old), name
    print(len(rows), 'files,', len(rows) * old.size, 'components per comparison, Photoshop:', host)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    verify(Path(sys.argv[1]), '--host' in sys.argv[2:])
