"""Read actual PSD color planes and blending records from both writers."""
import argparse
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import BlendMode
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('root', type=Path)
parser.add_argument('--report', type=Path)
args = parser.parse_args()


def check(folder, item):
    path = args.root / folder / item['file']
    doc = PSDImage.open(path)
    assert doc.size == (256, 256) and doc.depth == 8, path
    layer = doc[-1]
    clip = item.get('clip')
    assert layer.visible == (not clip or not clip.get('hidden')), path
    if clip is not None:
        assert len(doc) == 3 and layer.clipping, path
        assert layer.opacity == clip.get('clipOpacity', 112), path
        group = doc[1]
        assert group.blend_mode == BlendMode.PASS_THROUGH, path
        assert group.fill_opacity == clip.get('fill', 255), path
        assert group.opacity == clip.get('opacity', 255), path
        assert group.has_mask() == bool(clip.get('mask')), path
        assert len(group) == (3 if clip.get('adjustment') else 2), path
    elif 'group' in item:
        assert layer.is_group() and len(layer) == 2 and len(doc) == 2, path
        assert layer.blend_mode == BlendMode.PASS_THROUGH, path
        assert layer.fill_opacity == item['group'] and layer.opacity == 255, path
    elif 'opacity' in item:
        assert layer.opacity == item['opacity'] and layer.fill_opacity == 255, path
        assert layer.tagged_blocks.get_data(b'tsly', folder == 'returned'), path
        assert len(doc) == 2, path
    else:
        assert len(doc) == 3, path
    data = doc._record.image_data.get_data(doc._record.header)
    colors = np.frombuffer(b''.join(data[:3]), np.uint8).astype(np.int16)
    assert colors.size == 256 * 256 * 3, path
    return colors, [x.blend_mode for x in doc.descendants()]


items = json.loads((args.root / 'input' / 'cases.json').read_text('utf-8'))
assert items and len(items) == len({item['file'] for item in items})
results = []
for row in items:
    initial, modes = check('input', row)
    final, saved_modes = check('returned', row)
    assert modes == saved_modes, row
    delta = np.abs(final - initial)
    assert delta.max() <= 2 and delta.mean() < 0.4, (row, delta.max(), delta.mean())
    if 'color.psd' in row['file']:
        assert not np.any(delta), row
    results.append(dict(file=row['file'], samples=delta.size, peak=int(delta.max()),
                        mae=float(delta.mean())))
if args.report:
    args.report.write_text(json.dumps(results, indent=2) + '\n', encoding='utf-8')
print(len(results), 'pairs verified,', sum(row['samples'] for row in results),
      'samples, peak', max(row['peak'] for row in results),
      'MAE', np.mean([row['mae'] for row in results]))
