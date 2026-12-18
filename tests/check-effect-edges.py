"""Check the independent PSD/PSB planes before and after Photoshop recomposition."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
items = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(items) == len({case['file'] for case in items}) == 84
ours = hashlib.sha256()
photoshop = hashlib.sha256()
total = changed = maximum = 0


def check(path, case, digest):
    d = PSDImage.open(path)
    assert d.size == (case['width'], case['height']) and d.depth == 8 and d.channels == 3, path
    assert len(d) == case['layers'] and all(layer.visible for layer in d), path
    effects = d[1].effects
    assert effects and effects.enabled, path
    if case['file'].startswith('path-') or case['file'] in ('clipped-frame.psd', 'transparent-fill.psd'):
        assert d[1].kind == 'shape' and d[1].has_vector_mask(), path
        if len(d) == 3:
            assert d[2].clipping, path
    planes = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(planes) == 3 * d.width * d.height, path
    digest.update(case['file'].encode('ascii'))
    digest.update(planes)
    return np.frombuffer(planes, dtype=np.uint8).astype(np.int16)


for row in items:
    source = root / 'input' / row['file']
    values = check(source, row, ours)
    total += values.size
    if (root / 'returned').exists():
        reference = check(root / 'returned' / (source.stem + '.psd'), row, photoshop)
        error = abs(values - reference)
        exact = ('band-hairline.psd', 'clipped-frame.psd', 'transparent-fill.psd', 'path-inside-smooth.psd', 'path-center-smooth.psd')
        threshold = 0 if source.name.startswith('contour-') or source.name in exact else 1
        assert error.max() <= threshold, (row['file'], error.max(), error.argmax())
        maximum = max(maximum, int(error.max()))
        changed += int(np.count_nonzero(error))

assert ours.hexdigest() == 'f2cb824f5545dadbec81eb8d68b1aa9948fddf504968c4c108300c55b87d44c4'
print(len(items), 'editable RGB files,', total, 'channel values')
if (root / 'returned').exists():
    print('Photoshop max delta', maximum, 'different components', changed, photoshop.hexdigest())
