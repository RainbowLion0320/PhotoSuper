"""Read Lab axes, process black and alpha directly from the PSD stream."""
import hashlib
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
assert len(cases) == len({case['file'] for case in cases}) == 22
total = 0
digest = hashlib.sha256()


def inspect(path, row):
    d = PSDImage.open(path)
    assert d.depth == 8 and d.color_mode.name == row['mode'].upper()
    assert d.channels == (3 if row['mode'] == 'Lab' else 4) + (not row['paper'])
    if row.get('shapes'):
        assert len(d) == 7
        assert all(layer.kind == 'shape' and layer.has_stroke() and layer.has_vector_mask() for layer in d[1:])
    else:
        assert d.size == (256, 256) and len(d) == 3 and d[-1].opacity == row['opacity']
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.width * d.height * d.channels
    return data


for case in cases:
    name = case['file']
    data = inspect(root / 'returned' / name, case)
    assert data == inspect(root / 'input' / name, case), name
    total += len(data)
    digest.update(name.encode('ascii'))
    digest.update(data)
print(len(cases), 'Lab and CMYK files,', total, 'identical channel values', digest.hexdigest())
assert total == 5404160 and digest.hexdigest() == '8a31682eac629f64e7d79f3f4616c52c018a533fbc1380c8b602cddd3da3e42e'
