"""Compare the saved coverage ramp and regional style changes with actual Photoshop output."""
from pathlib import Path
import sys
import logging
import json
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
if not __debug__:
    raise RuntimeError('Enable assertions')
base = Path(sys.argv[1])
own, returned = base / 'display', base / 'display-return'


def merged(f):
    d = PSDImage.open(f)
    data = d._record.image_data.get_data(d._record.header)
    dtype = {8: 'u1', 16: '>u2', 32: '>f4'}[d.depth]
    planes = [np.frombuffer(b, dtype).reshape(d.height, d.width) for b in data]
    return np.stack(planes, axis=2).astype(float) * {8: 1, 16: 1/257, 32: 255}[d.depth]


def compare(f):
    edited = merged(f)
    source = merged(f.with_name(f.name.replace('mod-', 'orig-')))
    host = merged(returned / (f.stem + '.psd'))
    reference = merged(returned / (f.stem.replace('mod-', 'orig-') + '.psd'))
    assert edited.shape == host.shape == reference.shape == source.shape
    affected = np.any((edited != source) | (host != reference), axis=2)
    assert affected.sum() >= 120 and np.count_nonzero(host != reference) > 0
    diff = np.abs(edited[affected] - host[affected])
    assert diff.max() <= 1.001, (f.name, diff.max())
    return dict(name=f.name, pixels=int(affected.sum()), mae=float(diff.mean()), peak=float(diff.max()))


edges = [merged(folder / 'coverage.psd') for folder in (own, returned)]
assert all(v.shape == (900, 232, 3) for v in edges)
assert np.min(edges[1][120:776, -1, :]) > 254.999
assert np.max(edges[1][120:776, 0, :]) < 0.001
difference = np.abs(edges[0] - edges[1])
assert difference.max() < .001, difference.max()
result = [compare(f) for f in sorted(own.glob('mod-*.ps[bd]'))]
assert len(result) == 12
print('656 mask feather radii, peak =', difference.max(),
      'at 0..255 scale. 12 styled region edits, peak =', max(d['peak'] for d in result))
if len(sys.argv) > 2:
    Path(sys.argv[2]).write_text(json.dumps(dict(featherRadiusCount=656, maskPeak=float(difference.max()),
                                               changed=result), indent=2), encoding='utf-8')
