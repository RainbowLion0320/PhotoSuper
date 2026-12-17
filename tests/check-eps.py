"""Independent checks of the browser's EPS and DCS exports. Does not run PostScript."""
import json
import runpy
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

reader = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/verify-eps.py'))
source = Path('output/playwright')
eps = (source / 'print-test.eps').read_bytes()
assert eps == (source / 'print-unmodified.eps').read_bytes()
assert len(reader['plates'](eps)) == 3
smart = PSDImage.open(source / 'print-placed.psd')[-1].smart_object
assert smart.data == eps
dcs = reader['plates']((source / 'print-plates.dcs').read_bytes())
parts = reader['plates']((source / 'print-plates.zip').read_bytes())
assert len(dcs) == len(parts) == 4
assert dcs == parts == reader['merged'](source / 'print-plates.psd')
total = sum(255 - np.frombuffer(plane, 'u1').astype('i4') for plane in dcs)
summary = dict(
    peak=round(total.max() * 100 / 255, 2),
    over=int((total * 100 > 230 * 255).sum()),
    limit=230,
    pixels=len(total),
)
if (source / 'print-report.json').exists():
    report = json.loads((source / 'print-report.json').read_text())
    assert all(report['proof']['process'][key] == summary[key] for key in ['limit', 'peak', 'over'])
    assert report['proof']['pixels'] == summary['pixels']
print('EPS and four DCS plates agree across the embedded asset, ZIP and PSD.', summary)
