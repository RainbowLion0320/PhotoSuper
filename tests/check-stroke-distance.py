"""Verify editable single and multiple frame effects against native Photoshop planes."""
import hashlib
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
assert len(cases) == len({row['file'] for row in cases}) == 112
total = 0
digest = hashlib.sha256()


def read(path, row):
    d = PSDImage.open(path)
    assert d.size == (376, 192) and d.depth == 8 and d.channels == 3
    assert len(d) == 2 and d[-1].visible and d[-1].kind == 'pixel'
    assert all(e.position.name.lower() == row['position'] for e in d[-1].effects)
    assert [e.size for e in d[-1].effects] == row['sizes'], path
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.width * d.height * 3, path
    return data


for row in cases:
    f = row['file']
    data = read(root / 'returned' / f, row)
    assert data == read(root / 'input' / f, row), f
    total += len(data)
    digest.update(f.encode('ascii'))
    digest.update(data)
print(len(cases), 'editable stroke tests,', total, 'identical channel values', digest.hexdigest())
assert total == 24256512 and digest.hexdigest() == '7235b79c16fd55979e62c331867fa624d087d29f06dc17287086a9ab968de522'
