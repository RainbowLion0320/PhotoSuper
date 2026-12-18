"""Check raw files without relying on PhotoSuper's gradient renderer."""
import logging
import sys
from pathlib import Path
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
total = 0
files = list((root / 'input').glob('*.psd'))
assert len(files) == 16


def read(path):
    d = PSDImage.open(path)
    assert len(d) == 2 and d[-1].kind == 'gradientfill'
    assert d.width in (4, 64) and d.height in (4, 40)
    assert d.depth in (8, 16)
    g = d[-1].tagged_blocks.get_data(b'GdFl')
    assert bool(g[b'Dthr']) and b'noisePreSeed' not in g
    assert len(g[b'Grad'][b'Clrs']) == 2
    raw = b''.join(d._record.image_data.get_data(d._record.header))
    assert len(raw) == d.channels * d.width * d.height * (d.depth // 8)
    return raw, [(l.name, l.bbox, [ch.data for ch in l._channels]) for l in d]


for f in files:
    expected = read(f)
    assert read(root / 'redraw' / f.name) == expected, f
    total += len(expected[0])
print(len(files), 'legacy gradient PSDs, unchanged layer channels and', total, 'identical merged bytes')
