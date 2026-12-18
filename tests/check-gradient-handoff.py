"""Check protected gradients without using the PhotoSuper reader."""
import hashlib
import io
import json
import sys
from pathlib import Path

from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
if not __debug__ or len({row['file'] for row in cases}) != 14:
    raise ValueError('Expected 14 distinct fixtures with assertions enabled')


def inspect(path, checksum):
    doc = PSDImage.open(path)
    assert doc.size == (108, 76) and len(doc) == 2 and doc[1].name == 'Badge', path
    data = doc[0].smart_object.data
    assert hashlib.sha256(data).hexdigest() == checksum, path
    proxy = PSDImage.open(io.BytesIO(data))
    assert not proxy[0].visible, path
    source = PSDImage.open(io.BytesIO(proxy[0].smart_object.data))
    assert len(source) == 2, path
    tags = source[1].tagged_blocks
    key = next(tag for tag in tags if tag.value in {b'GdFl', b'vscg', b'grdm', b'lfx2', b'lmfx'})
    value = tags.get_data(key)
    if key.value == b'grdm':
        assert len(value.color_stops) == 101, path
    else:
        if b'Grad' not in value:
            value = value[next(k for k in (b'GrFl', b'FrFX', b'OrGl') if k in value)]
        grad = value[b'Grad']
        assert len(grad[b'Trns']) == 101, path
        assert len(grad[b'Clrs']) == (2 if 'opacity' in path.stem else 101), path
    return doc._record.image_data.get_data(doc._record.header)


host = (root / 'returned').is_dir()
for case in cases:
    original = root / 'input' / case['file']
    samples = inspect(original, case['hash'])
    if host:
        target = root / 'returned' / (original.stem + '.psd')
        assert samples == inspect(target, case['hash']), original
print(len(cases), 'protected gradients with all original stops, checked Photoshop resave:', host)
