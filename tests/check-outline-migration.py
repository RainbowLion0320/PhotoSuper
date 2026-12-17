"""Verify live geometry, stroke transparency and merged samples in two PSD writers."""
import argparse
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("root", type=Path)
parser.add_argument("--report", type=Path)
args = parser.parse_args()


def check(folder, spec):
    path = args.root / folder / spec['file']
    doc = PSDImage.open(path)
    assert doc.size == (128, 128) and doc.depth == spec['depth'], path
    assert len(doc) == (3 if spec['clip'] else 2), path
    if spec['clip']:
        assert doc[-1].clipping, path
    layer = doc[1]
    assert layer.kind == 'shape' and layer.has_vector_mask() and layer.visible, path
    info = layer.tagged_blocks.get_data(b'vstk')
    assert info and info[b'strokeEnabled'] and info[b'fillEnabled'], path
    position = b'strokeStyleAlign' + spec['position'].title().encode('ascii')
    assert info[b'strokeStyleLineAlignment'].enum == position, path
    assert abs(float(info[b'strokeStyleLineWidth']) - spec['width']) < 1e-4, path
    content = info[b'strokeStyleContent']
    if spec['alpha'] < 1:
        gradient = content[b'Grad']
        assert len(gradient[b'Trns']) == 2 and len(gradient[b'Clrs']) == 2, path
        for stop in gradient[b'Trns']:
            assert abs(float(stop[b'Opct']) / 100 - spec['alpha']) <= 1 / 255, path
        colors = [stop[b'Clr '] for stop in gradient[b'Clrs']]
    else:
        colors = [content[b'Clr ']]
    for color in colors:
        assert max(abs(float(color[k]) - v) for k, v in zip(
            (b'Rd  ', b'Grn ', b'Bl  '), (255, 0, 0))) < 0.01, path
    effects = layer.tagged_blocks.get_data(b'lfx2') or layer.tagged_blocks.get_data(b'lmfx')
    if spec['frame']:
        assert effects[b'FrFX'][b'enab'], path
    if spec['overlay']:
        assert effects[b'SoFi'][b'enab'], path
    data = doc._record.image_data.get_data(doc._record.header)
    pixels = np.frombuffer(b''.join(data[:3]), 'u1' if doc.depth == 8 else '>u2')
    assert pixels.size == 3 * doc.width * doc.height
    return pixels.astype(float) / (1 if doc.depth == 8 else 257)


rows = json.loads((args.root / "input" / "cases.json").read_text("utf-8"))
assert rows and len(rows) == len({row['file'] for row in rows})
results = []
for item in rows:
    initial = check("input", item)
    edited = check("returned", item)
    delta = np.abs(initial - edited)
    assert delta.max() <= 1.01 and delta.mean() < 0.25, (item['file'], delta.max(), delta.mean())
    results.append(dict(file=item['file'], depth=item['depth'], samples=delta.size,
                        mae=float(delta.mean()), peak=float(delta.max())))
if args.report:
    args.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
print(len(results), "pairs,", sum(row['samples'] for row in results),
      "samples, peak", max(row['peak'] for row in results),
      "MAE", np.mean([row['mae'] for row in results]))
