"""Cross-check live style records and actual merged channels after Adobe rewrites."""
import argparse
import json
import logging
import math
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('root', type=Path)
parser.add_argument('--report', type=Path)
args = parser.parse_args()


def verify(folder, row):
    path = folder / row['file']
    doc = PSDImage.open(path)
    assert doc.size == (256, 256) and doc.depth == row['depth'] and len(doc) == 2, path
    layer = doc[-1]
    tags = layer.tagged_blocks
    fx = tags.get_data(b'lmfx') or tags.get_data(b'lfx2')
    assert fx and layer.visible, path
    if row['kind'] == 'bevel':
        b = fx[b'ebbl']
        assert b[b'enab'] and abs(float(b[b'blur']) - row['size']) < 1e-4, path
        assert abs(float(b[b'srgR']) / 100 - row['strength']) < 1e-5, path
        old = tags.get_data(b'lrFX')[b'bevl']
        radius = row['size'] / (2 if row['bevelStyle'] in ('emboss', 'pillow emboss') else 1)
        px = min(20, max(1, radius * row['strength']))
        assert abs(old.depth / 65536 - px) < 1e-4, (path, old.depth / 65536, px)
        assert abs(old.blur / 65536 - radius) < 1e-4, (path, old.blur / 65536, radius)
    else:
        frames = fx.get(b'frameFXMulti') or [fx.get(b'FrFX')]
        active = [s for s in frames if s and s[b'enab']]
        assert len(active) == (2 if row['file'].startswith('multiply-') else 1), path
        assert abs(float(active[0][b'Sz  ']) - row['size']) < 1e-4, path
        assert bool(active[0].get(b'overprint', False)) == row['overprint'], path
    data = doc._record.image_data.get_data(doc._record.header)
    rgb = np.stack([np.frombuffer(channel, 'u1' if doc.depth == 8 else '>u2')
                    for channel in data[:3]]).astype(np.float64)
    assert rgb.shape == (3, 65536), path
    return rgb / (257 if doc.depth == 16 else 1)


results = []
for first, second in [('input', 'source'), ('edited', 'returned')]:
    rows = json.loads((args.root / first / 'cases.json').read_text(encoding='utf-8'))
    assert len(rows) >= 41
    for row in rows:
        a = verify(args.root / first, row)
        b = verify(args.root / second, row)
        diff = np.abs(a-b)
        results.append(dict(file=row['file'], phase=first, mae=float(diff.mean()),
                            peak=float(diff.max()), samples=int(diff.size)))

if args.report:
    args.report.write_text(json.dumps(results, indent=2) + '\n', encoding='utf-8')
for r in results:
    assert math.isfinite(r['mae']) and r['mae'] <= .35 and r['peak'] <= 8, r
print(len(results), 'style comparisons,', sum(r['samples'] for r in results),
      'channel samples, peak', max(r['peak'] for r in results))
