"""Independently validate pattern-roundtrip.js edits, names and original VMAL plates."""
from pathlib import Path
import logging
import json
import sys
import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
identifier = '981c0c81-0db1-4633-abc7-850f98a6859f'


def patterns(d):
    blocks = d._record.layer_and_mask_information.tagged_blocks
    if blocks:
        for key in (b'Patt', b'Pat2', b'Pat3'):
            for item in blocks.get_data(key) or []:
                yield key, item


def check(row, root):
    if row.get('skipped'):
        return {'skipped': row['skipped']}
    if row.get('error'):
        raise ValueError(row['error'])
    assert Path(row['name']).name == row['name']
    a = PSDImage.open(row['file'])
    b = PSDImage.open(root / row['name'])
    assert (a.size, a.version, a.depth, a.color_mode) == (b.size, b.version, b.depth, b.color_mode)
    assert len(b._record.image_data.get_data(b._record.header)) == b.channels
    before, after = list(a.descendants()), list(b.descendants())
    assert len(after) == max(len(before), 1) + 1
    planes = 0
    for old, new in zip(before, after):
        assert old.name == new.name and old.kind == new.kind and old.layer_id == new.layer_id
        assert [(c.compression, c.data) for c in old._channels] == [(c.compression, c.data) for c in new._channels]
        planes += len(old._channels)
    layer = after[-1]
    assert layer.name == 'Stripe' and layer.kind == 'patternfill'
    fill = layer.tagged_blocks.get_data(b'PtFl')
    assert fill[b'Ptrn'][b'Idnt'].value.rstrip('\0') == identifier
    assert fill[b'Ptrn'][b'Nm  '].value.rstrip('\0') == '横纹 · Stripe'
    assert not fill[b'Lnkd'] and float(fill[b'Scl ']) == 175 and float(fill[b'Angl']) == -15
    assert float(fill[b'phase'][b'Hrzn']) == 5 and float(fill[b'phase'][b'Vrtc']) == -7
    source, target = list(patterns(a)), list(patterns(b))
    assert len(target) == len(source)+1
    rest = [(k, p) for k, p in target if p.pattern_id != identifier]
    for (old_key, old), (new_key, new) in zip(source, rest):
        assert old_key == new_key and old.tobytes() == new.tobytes(), 'record changed'
    added = [p for k, p in target if p.pattern_id == identifier and k == {8: b'Patt', 16: b'Pat2', 32: b'Pat3'}[b.depth]]
    assert len(added) == 1 and len(rest) == len(source)
    p = added[0]
    assert p.name.rstrip('\0') == '横纹 · Stripe' and tuple(p.point) == (8, 15)
    plates = np.stack([np.frombuffer(c.get_data(), dtype='u1') for c in p.data.channels if c.is_written], axis=-1)
    expected = (np.arange(8*15*4).reshape(-1, 4) * 37 + 17) % 256
    np.testing.assert_array_equal(plates, expected)
    return {'ok': True, 'planes': planes, 'original': len(source), 'embedded': bool(source), 'high': b.depth > 8}
if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = check(row, root)
        except Exception as e:
            result = {'error': str(e)[:400] or type(e).__name__}
        print(json.dumps({'file': row['file'], **result}, ensure_ascii=False))
