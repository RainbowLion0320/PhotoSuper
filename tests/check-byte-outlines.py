"""Independent raw comparison after Photoshop redraws thin editable outlines."""
import hashlib
import json
from pathlib import Path
import sys

from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(cases) == len({c['file'] for c in cases}) == 8
digest = hashlib.sha256()


def read(path):
    doc = PSDImage.open(path)
    assert doc.size == (1024, 512) and doc.depth == 8 and doc.channels == 4, path
    assert len(doc) == 33 and len({layer.name for layer in doc}) == 33, path
    for layer in doc[1:]:
        assert layer.visible and layer.kind == 'shape' and layer.has_vector_mask(), path
        assert len(layer.vector_mask.paths) == 1, path
        assert len(layer.vector_mask.paths[0]) == 5, path
    planes = b''.join(doc._record.image_data.get_data(doc._record.header))
    assert len(planes) == 4 * 1024 * 512
    return planes


for case in cases:
    name = case['file']
    output = read(root / 'input' / name)
    reference = read(root / 'returned' / name)
    assert output == reference, name
    digest.update(name.encode('ascii'))
    digest.update(reference)
assert digest.hexdigest() == '9eea6490e47af709c74f205f8f017917580abfc00f24a371feaaf3c1457440bb'
print('8 editable files, 256 outlined shapes, 16777216 identical channel values')
