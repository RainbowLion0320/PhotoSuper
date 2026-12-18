"""Reopen the layered source and native return, including the 16-bit PSB handoff."""
import hashlib
import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
rows = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
expected = {
    12: (1860096, 'eb5b91f1e0414b4fae94274bf4d710faeb612ddf01dabdcd4e50e22d02c36f0e'),
    47: (9240576, '47b07c4a113b26268a808ed5e684d623b1d7d357afb3b77ec2d2e806e62288df'),
    72: (9437184, 'd2245d8a2c0808d125981318986251e6881a79781fe70712dfcdc51c4634c166'),
    108: (7077888, 'e6083c2e6d6d2f02423ab9a07c0e3f7bda3b38ebf037e047eb095b97f224f767'),
}
if not __debug__ or len(rows) not in expected or len(rows) != len({r['file'] for r in rows}):
    raise ValueError('Use an entire series with assertions enabled')


def read(path, row):
    doc = PSDImage.open(path)
    assert doc.version == (2 if path.suffix == '.psb' else 1), path
    if 'ops' in row:
        ops = row['ops']
        assert doc.size == (256, len(ops)) and doc.channels == 3 and doc.depth == 8, path
        assert len(doc) == len(ops) + 1, path
        for y, op in enumerate(ops):
            layer = doc[y + 1]
            assert layer.kind == op['kind'] and layer.visible, path
            assert layer.mask.bbox == (0, y, 256, y + 1), path
    else:
        assert len(doc) == 2 and doc.size == (256, 256), path
        assert doc.depth == row['depth'] and doc.channels == (3 if row.get('mode') == 'RGB' else 1), path
        assert doc[-1].visible and doc[-1].kind == ('levels' if len(rows) == 47 else 'exposure'), path
    raw = b''.join(doc._record.image_data.get_data(doc._record.header))
    assert len(raw) == doc.channels * doc.width * doc.height * (doc.depth // 8), path
    if 'ops' not in row:
        return raw
    return np.frombuffer(raw, dtype='u1').reshape(3, doc.height, doc.width)


def check_steps(ours, native, row):
    delta = abs(ours.astype(int) - native)
    assert delta.max() <= 1, row['file']
    for y in np.flatnonzero(delta.any(axis=(0, 2))):
        op = row['ops'][y]
        assert op['kind'] == 'curves' and len(op['points']) == 2, row['file']
        (x0, y0), (x1, y1) = op['points']
        x = np.flatnonzero(delta[:, y, :].any(axis=0))
        assert np.all((x > x0) & (x < x1)), row['file']
        # Permit only a mathematically exact half, never a shifted knot
        # or a neighboring value. Verify that both results bracket it.
        twice = 2 * (x - x0) * (y1 - y0)
        assert np.all(twice % (2 * (x1 - x0)) == x1 - x0), row['file']
        target = 2 * y0 + twice // (x1 - x0)
        for image in (ours, native):
            assert np.all(abs(2 * image[:, y, x].astype(int) - target) == 1), row['file']
    return np.count_nonzero(delta)


digest = hashlib.sha256()
count = changed = 0
for row in rows:
    name = row['file']
    src = root / 'input' / name
    dst = root / 'returned' / src.with_suffix('.psd').name
    ours, native = read(src, row), read(dst, row)
    if 'ops' in row:
        changed += check_steps(ours, native, row)
        native = native.tobytes()
    else:
        assert ours == native, name
    digest.update(name.encode('ascii'))
    digest.update(native)
    count += len(native) // (row.get('depth', 8) // 8)
assert changed <= 1725
assert (count, digest.hexdigest()) == expected[len(rows)]
print(f'{len(rows)} layered files, {count} channels, {changed} differing exact half-steps')
