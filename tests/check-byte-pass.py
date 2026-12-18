"""Independently check each isolated or pass-through group's flags and native merged planes."""
import hashlib
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage
from psd_tools.constants import BlendMode

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
isolated = '--isolated' in sys.argv[2:]
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(cases) == len({case['file'] for case in cases}) == (260 if isolated else 150)
total = 0
digest = hashlib.sha256()


def read(path):
    d = PSDImage.open(path)
    assert d.size == (256, 128) and d.depth == 8 and d.channels in (3, 4)
    assert len(d) == 2 and d[-1].is_group(), path
    assert (d[-1].blend_mode == BlendMode.PASS_THROUGH) != isolated, path
    if not isolated:
        assert d[-1].fill_opacity == 179
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == d.channels * 32768, path
    flags = []
    for layer in d[-1]:
        assert layer.visible and layer.kind == 'pixel', path
        flags.append((layer.blend_mode, layer.opacity, layer.fill_opacity,
                      bool(layer.tagged_blocks.get_data(b'tsly', 1))))
    return data, flags, d[-1].blend_mode, d[-1].has_mask(), d[-1].opacity, d[-1].fill_opacity


for case in cases:
    f = case['file']
    item = read(root / 'input' / f)
    reference = read(root / 'returned' / f)
    assert item == reference, f
    data = reference[0]
    total += len(data)
    digest.update(f.encode('ascii'))
    digest.update(data)
print(len(cases), 'editable groups,', total, 'identical channel values', digest.hexdigest())
if isolated:
    assert total == 31522816 and digest.hexdigest() == '30f22b1d79a271663daa752f197f4568868957542a4d9e4cefce81b70ed9c1f8'
else:
    assert total == 18022400 and digest.hexdigest() == 'cb098035289955ae5a328e328d3577939f37b2f6af43966182e19acee1559343'
