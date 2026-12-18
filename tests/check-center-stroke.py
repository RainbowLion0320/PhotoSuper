"""Verify the two sides of a centered frame against native Photoshop planes."""
import hashlib
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
assert len(cases) == len({row['file'] for row in cases}) == 54
total = 0
digest = hashlib.sha256()


def read(path, row):
    d = PSDImage.open(path)
    assert d.size == (280, 64) and d.depth == 8
    assert d.channels == (4 if row['kind'] == 'clear' else 3)
    assert len(d) == 2 and d[-1].visible and d[-1].kind == 'pixel'
    effects = list(d[-1].effects)
    assert len(effects) == (1 if row['kind'] == 'plain' else 2)
    stroke, = (e for e in effects if type(e).__name__ == 'Stroke')
    assert stroke.position.name == 'CENTER' and stroke.size == row['size']
    assert stroke.blend_mode.name.lower() == row['mode']
    assert stroke.opacity == round(100 * row['opacity'])
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.width * d.height * d.channels, path
    return data


for row in cases:
    f = row['file']
    data = read(root / 'returned' / f, row)
    assert data == read(root / 'input' / f, row), f
    total += len(data)
    digest.update(f.encode('ascii'))
    digest.update(data)
print(len(cases), 'editable stroke tests,', total, 'identical channel values', digest.hexdigest())
assert total == 3225600 and digest.hexdigest() == 'f822555f682b1c45d08c4b58f3c4862395cef90f6c0e9466b613a187d885d2a7'
