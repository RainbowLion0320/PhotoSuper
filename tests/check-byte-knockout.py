"""Check every saved channel and the independent knockout flags after a Photoshop save."""
import hashlib
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(cases) == len({case['file'] for case in cases}) == 157
total = 0
digest = hashlib.sha256()


def read(path):
    d = PSDImage.open(path)
    assert d.size == (256, 256) and d.depth == 8 and d.channels in (3, 4)
    assert len(d) == 3 and len(d[-1]) == 2 and d[-1].is_group(), path
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.channels * 65536, path
    flags = []
    for layer in d[-1]:
        assert layer.visible and layer.kind == 'pixel', path
        flags.append((layer.blend_mode, layer.opacity, layer.fill_opacity,
                      int(layer.tagged_blocks.get_data(b'knko', 0))))
    return data, d[-1].blend_mode, flags


for case in cases:
    f = case['file']
    item = read(root / 'input' / f)
    reference = read(root / 'returned' / f)
    assert item == reference, f
    data = reference[0]
    total += len(data)
    digest.update(f.encode('ascii'))
    digest.update(data)
assert total == 31457280 and digest.hexdigest() == 'db3a5b08d11f153821ba74744c4ac47406cb9e5f6de4c3cba18e8c64463acff9'
print(len(cases), 'editable groups,', total, 'identical channel values')
