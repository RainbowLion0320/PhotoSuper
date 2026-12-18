"""Independently check editable shadows and nested groups and native merged planes."""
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
assert len(cases) == len({case['file'] for case in cases}) == 100
total = 0
digest = hashlib.sha256()


def read(path):
    d = PSDImage.open(path)
    assert d.size == (192, 128) and d.depth == 8 and d.channels in (3, 4)
    assert len(d) == 2
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.channels * 24576, path
    flags = []
    for layer in d.descendants():
        assert layer.visible, path
        shadows = [item for item in layer.effects if item.__class__.__name__ == 'DropShadow' and item.enabled]
        flags.append((layer.kind, layer.blend_mode, layer.opacity, layer.fill_opacity,
                      tuple((e.blend_mode, e.opacity, e.size) for e in shadows)))
    assert any(f[-1] for f in flags)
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
print(len(cases), 'files with editable shadows,', total, 'identical channel values', digest.hexdigest())
assert total == 8601600 and digest.hexdigest() == 'fcd4d0d8f13a48b4fd7fe8cf189cda2c694463af071165f310ab1ac29bd4f789'
