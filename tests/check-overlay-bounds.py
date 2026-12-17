"""Validate live gradient overlays and the unconverted Photoshop composite planes."""
from pathlib import Path
import json
import sys

import numpy as np
from tone_check import PSDImage, measure


def read(folder, row):
    path = folder / row['file']
    doc = PSDImage.open(path)
    assert len(doc) == 2 and doc.size == (109, 87) and doc.depth == row['depth'], path
    top = doc[1]
    assert top.kind == 'pixel' and top.name == 'Soft', path
    assert top.has_mask() == (row['kind'] in ('mask', 'lowmask')), path
    desc = top.tagged_blocks.get_data(b'lfx2')[b'GrFl']
    assert desc[b'enab'].value and desc[b'Algn'].value == row.get('align', True), path
    assert float(desc[b'Angl']) == row.get('angle', 90), path
    radial = row.get('style') == 'radial'
    assert desc[b'Type'].enum == (b'Rdl ' if radial else b'Lnr '), path
    assert abs(float(desc[b'Scl ']) - (112 if radial else 100)) < 1e-6, path
    assert len(desc[b'Grad'][b'Clrs']) == 3, path
    values = doc._record.image_data.get_data(doc._record.header)[:3]
    return np.frombuffer(b''.join(values), {8: 'u1', 16: '>u2', 32: '>f4'}[doc.depth])


def compare(root):
    rows = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
    assert len(rows) == len({row['file'] for row in rows}) == 80
    for depth in (8, 16, 32):
        errors = []
        for row in rows:
            if row['depth'] != depth:
                continue
            a = read(root / 'input', row)
            b = read(root / 'returned', row)
            diff = measure(a, b, depth)
            assert diff.size == 3 * 109 * 87 and np.isfinite(diff).all()
            assert diff.max() <= 1.0, (row, diff.max())
            errors.append(diff)
        values = np.concatenate(errors)
        print(depth, len(errors), values.size, 'peak', float(values.max()), 'mean', float(values.mean()))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    compare(Path(sys.argv[1]))
