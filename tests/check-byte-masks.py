"""Independently check each mask, dissolve flag and native merged plane."""
import hashlib
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage
from psd_tools.constants import BlendMode

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(cases) == len({case['file'] for case in cases}) == 96
total = 0
digest = hashlib.sha256()


def read(path):
    d = PSDImage.open(path)
    assert d.size == (256, 128) and d.depth == 8 and d.channels in (3, 4)
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.channels * 32768, path
    flags = []
    for layer in list(d)[1:]:
        assert layer.visible and layer.kind in ('pixel', 'shape'), path
        flags.append((layer.blend_mode, layer.opacity, layer.fill_opacity,
                      bool(layer.tagged_blocks.get_data(b'tsly', 1)),
                      layer.has_vector_mask(), layer.has_mask() and not layer.mask.disabled))
    return data, flags


for case in cases:
    f = case['file']
    item = read(root / 'input' / f)
    reference = read(root / 'returned' / f)
    assert item == reference, f
    data = reference[0]
    total += len(data)
    digest.update(f.encode('ascii'))
    digest.update(data)
print(len(cases), 'editable mask and dissolve files,', total, 'identical channel values', digest.hexdigest())
assert total == 11796480 and digest.hexdigest() == '1bfce9b480c60a0da881902d67f805f64ab7a33c43dd673cb85d55803556663c'
