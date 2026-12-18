"""Measure type transfer with a neutral card, then verify independent color cards.

Only the Photoshop 16-bit transfer responses are used for calibration. With
--emit, write a new JS module to a fresh path for review. Without --emit,
require the repository's curves and all saved composite planes to agree.
"""
import argparse
import hashlib
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
peak = 32768
levels = np.arange(peak + 1)
points = np.linspace(0, peak, 256)
grid = levels[::8]


def nearest(x):
    return np.floor(x + .5).astype(np.int64)


def read(path, depth):
    doc = PSDImage.open(path)
    assert doc.depth == depth and doc.size == (256, 256), path
    assert len(doc) == 3 and doc[-1].kind == 'type' and doc[-1].visible and not doc[1].visible, path
    raw = b''.join(doc._record.image_data.get_data(doc._record.header)[:3])
    data = np.frombuffer(raw, dtype='u1' if depth == 8 else '>u2').reshape(3, -1)
    return data.astype(int) if depth == 8 else nearest(data.astype(float) * peak / 65535)


def inverse(stops):
    forward = nearest(np.interp(grid, points, stops))
    return nearest(np.interp(grid, forward, grid))


def calibrate(planes):
    back = planes[0, :peak + 1].copy()
    assert np.array_equal(back, planes[1, :peak + 1][::-1])
    # Fully transparent paint skips the conversion. Reconstruct the
    # first inverse knot from its midpoint, including black plateaus.
    back[0] = 8 * round((2 * int(back[4]) - int(back[8])) / 8)
    assert np.array_equal(back, nearest(np.interp(levels, grid, back[::8])))
    stops = nearest(np.interp(points, back, levels))
    stops[0], stops[-1] = 0, peak
    stops[stops < 64] = 8 * nearest(stops[stops < 64] / 8)

    def errors(i):
        # Each knot changes only its two adjacent intervals. The blue
        # plane disambiguates ties on the inverse ramp using the forward
        # transfer. Both are measured in the same synthetic exposure.
        lo, hi = int(points[i - 1]) + 1, min(peak - 1, int(points[i + 1]))
        u = levels[lo:hi]
        forward = nearest(np.interp(u, points, stops))
        encoded = back[nearest((forward + peak) / 2)]
        return int(np.abs(inverse(stops) - back[::8]).sum() +
                   np.abs(encoded - planes[2, peak + 1 + lo:peak + 1 + hi]).sum())

    for _ in range(4):
        changed = False
        for i in range(1, 255):
            old = int(stops[i])
            best, cost = old, errors(i)
            step = 8 if old < 64 else 1
            for candidate in (old - step, old + step):
                if stops[i - 1] <= candidate <= stops[i + 1]:
                    stops[i] = candidate
                    score = errors(i)
                    if score < cost:
                        best, cost = candidate, score
            stops[i] = best
            changed |= best != old
        if not changed:
            break
    assert np.array_equal(inverse(stops), back[::8])
    forward = nearest(np.interp(levels, points, stops))
    dark = back[nearest(forward * (peak - levels) / peak)]
    light = back[nearest((forward + peak) / 2)]
    assert np.array_equal(dark[1:-1], planes[2, 1:peak])
    assert np.array_equal(light[:-2], planes[2, peak + 1:])
    return stops.tolist()


def module(curves):
    lines = ['// Native 1.45 type-blending transfer, sampled on the 256 neutral levels.',
             '// Generated from synthetic 16-bit ramps by tests/check-type-light.py.',
             '// One response per distinct ICC transfer curve. No document pixels.',
             'export const textLight = {']
    for name, values in curves.items():
        if name == 'wide-gamut':
            assert values == curves['adobe-rgb']
            continue
        lines.append("  '" + name + "': [")
        for i in range(0, 256, 16):
            lines.append('    ' + ', '.join(map(str, values[i:i + 16])) + ',')
        lines.append('  ],')
    return '\n'.join(lines + ['}', ''])


parser = argparse.ArgumentParser()
parser.add_argument('root', type=Path)
parser.add_argument('--emit', type=Path)
args = parser.parse_args()
rows = json.loads((args.root / 'input/cases.json').read_text(encoding='utf8'))
assert len(rows) == len({item['file'] for item in rows}) == 40
curves = {}
for item in rows:
    if item['depth'] == 16 and item['kind'] == 'transfer':
        curves[item['profile']] = calibrate(read(args.root / 'returned' / item['file'], 16))
assert len(curves) == 10
generated = module(curves)
if args.emit:
    with args.emit.open('x', encoding='utf8', newline='\n') as target:
        target.write(generated)
    print('Measured', len(curves), 'neutral transfers.')
else:
    assert generated == (Path(__file__).parents[1] / 'core/type-light-data.js').read_text(encoding='utf8')
    counts = {8: 0, 16: 0}
    controls = hashlib.sha256()
    for item in rows:
        depth = item['depth']
        src, dst = (read(args.root / folder / item['file'], depth) for folder in ('input', 'returned'))
        delta = abs(dst - src)
        assert not delta.any(), (item['file'], np.count_nonzero(delta), delta.max())
        if item['kind'] == 'random':
            controls.update(item['file'].encode('ascii'))
            controls.update(dst.astype('u1' if depth == 8 else '>u2').tobytes())
        counts[depth] += src.size
    print('Exact native levels after Photoshop recomposition', counts)
    print('Photoshop random controls', controls.hexdigest())
