"""Verify the live layer structure and every merged color sample independently."""
import hashlib
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
cases = sorted((root / 'input').glob('*.psd'))
expected = ['8e124cdca458da51efdb538897a16e2a0871d8a802cae33c43704352ee3b3b38',
            '1ff8d2cb6e4ad644cd6ef5665341f6e120b6966c8b6128079b0c224f6d9c822d',
            'e686b5a056e1605b5ebb34368cc92e0f7981a2dfd572c289ae434b0c9c301464',
            'bfb65161b0d1603739bf01d4e1971053330f1fad3eaf05e1c4bb4ed421c180c5',
            'c4b210320ff0baa94fad5bcc6351b2702e49efdf26307be37b479273b013c4a3']
digests = [hashlib.sha256() for _ in expected]
inks = {'ink-darker.psd': 'fd2013aa679e6fd257dba02160b3c7aee96226f0c2fda84fe07caf626933792c',
        'ink-lighter.psd': '12469269071c133d2ba5337b62b0337df5fdef728d87c10f424620f74940d5f5'}
if not __debug__ or len(cases) != 315 + len(inks):
    raise ValueError('Expected 317 cases and enabled assertions')


def read(path):
    d = PSDImage.open(path)
    size, count = (512, 4) if path.name in inks else (256, 3)
    assert d.size == (size, size) and d.depth == 8 and len(d) == 3, path
    alpha = path.name.startswith(('half-', 'pair-', 'ranges-'))
    if alpha:
        count += 1
    assert d.channels == count and [l.visible for l in d] == [not alpha, True, True], path
    data = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(data) == size * size * count
    ranges = d[-1]._record.blending_ranges
    neutral = [(0, 65535)] * 2
    channels = (ranges.channel_ranges or []) + [neutral] * count
    return data, d[-1].blend_mode, d[-1].fill_opacity, ranges.composite_ranges or neutral, channels[:count]


for f in cases:
    first = read(f)
    if (root / 'returned').exists():
        second = read(root / 'returned' / f.name)
        assert first == second, f.name
    if f.name in inks:
        assert hashlib.sha256(first[0]).hexdigest() == inks[f.name]
        continue
    group = {'coverage': 2, 'interior': 3, 'half': 4, 'pair': 4, 'ranges': 4}.get(
        f.stem.split('-')[0], int(f.stem.split('-')[-1].isdigit()))
    digest = digests[group]
    digest.update(f.name.encode('ascii'))
    digest.update(first[0])
assert [d.hexdigest() for d in digests] == expected
print(len(cases), 'RGB and CMYK ramps verified against Photoshop 27.4,',
      (len(cases)-len(inks))*256*256*3 + 160*256*256 + len(inks)*512*512*4, 'matching components')
