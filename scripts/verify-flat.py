"""Independent reader for flat-roundtrip.js, including all ACT bytes and color indices."""
import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
TYPES = {8: 'u1', 16: '>u2', 32: '>f4'}
MAX = {8: 255, 16: 65535, 32: 1}


def verify(src, item, root, row):
    if item.get('error'):
        raise ValueError(item['error'])
    assert item.get('edited')
    assert Path(item['name']).name == item['name']
    doc = PSDImage.open(root / item['name'])
    assert (doc.size, doc.version) == (src.size, src.version)
    assert not list(doc.descendants())
    w, h = src.size
    planes = doc._record.image_data.get_data(doc._record.header)
    assert doc.channels == len(planes)
    mode = item['op']['mode']
    if mode == 'Bitmap':
        assert doc.depth == 1 and doc.color_mode == 0 and doc.channels == 1
        shape = (h, (w + 7) // 8)
        raw = np.frombuffer(planes[0], 'u1').reshape(shape)
        actual = np.unpackbits(raw, axis=1)
        assert not actual[:, w:].any(), 'row padding'
        return {'bitmap': 1, 'bits': w*h}
    if mode == 'Indexed':
        assert doc.depth == 8 and doc.color_mode == 2
        assert doc.channels == row['extra']+1
        colors = item['colors']
        assert doc.image_resources.get_data(1046) == colors
        assert doc.image_resources.get_data(1047) == item.get('alpha')
        palette = np.frombuffer(doc._record.color_mode_data.value, 'u1').reshape(3, 256)
        ids = np.frombuffer(planes[0], 'u1').reshape(h,w)
        assert ids.max() < colors <= item['op']['colors']
        for field in ('modified','act'):
            assert Path(item[field]).name == item[field]
        act = (root / item['act']).read_bytes()
        assert len(act) == 772
        assert act[:768] == palette.T.tobytes()
        assert int.from_bytes(act[768:770], 'big') == colors
        assert int.from_bytes(act[770:], 'big') == item.get('alpha', 65535)
        updated = PSDImage.open(root / item['modified'])
        after = np.frombuffer(updated._record.color_mode_data.value, 'u1').reshape(3, 256)
        assert np.array_equal(after[:,0], [57,13,180])
        assert np.array_equal(after[:,1:], palette[:,1:])
        assert updated._record.image_data.tobytes() == doc._record.image_data.tobytes()
        fields = {'indexed': 1, 'indices': w*h, 'transparent': int('alpha' in item)}
    else:
        assert mode == 'Multichannel' and doc.color_mode == 7 and doc.depth == item['op']['depth']
        assert doc.channels == item['channels']
        assert len(doc.image_resources.get_data(1045)) == doc.channels
        fields = {'multi': 1, 'plates': doc.channels}
    assert all(len(c) == w*h*(doc.depth//8) for c in planes)
    if row['extra']:
        original = src._record.image_data.get_data(src._record.header)
        for j in range(1, row['extra']+1):
            expected = np.frombuffer(original[-j], TYPES[src.depth]).astype(float) / MAX[src.depth]
            values = np.frombuffer(planes[-j], TYPES[doc.depth])
            assert np.array_equal(values, np.floor(np.clip(expected, 0, 1)*MAX[doc.depth]+.5)), 'plate'
    fields['extra'] = row['extra']
    return fields


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        src = PSDImage.open(row['file'])
        for item in row['items'] or [{'error': row.get('error', 'no output')}]:
            try:
                result = {'ok': True, **verify(src, item, root, row)}
            except Exception as error:
                result = {'error': str(error) or type(error).__name__, 'op': item.get('op')}
            print(json.dumps({'file': row['file'], **result}))
