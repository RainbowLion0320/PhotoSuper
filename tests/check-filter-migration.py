"""Read synthetic Photoshop controls, PhotoSuper edits and Photoshop returns independently."""
import argparse
import json
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('root', type=Path)
parser.add_argument('--returned', action='store_true')
parser.add_argument('--report', type=Path)
parser.add_argument('--browser', type=Path, help='PSD downloaded by browser.extrude.js')
args = parser.parse_args()
base = args.root


def read(path):
    doc = PSDImage.open(path)
    layers = [layer for layer in doc.descendants() if layer.kind == 'smartobject']
    assert len(layers) == 1 and doc.depth in (8, 16)
    layer = layers[0]
    assert layer.smart_object.kind == 'data', path
    # Read the actual stored smart layer, not the optional merged composite.
    x, y, r, b = layer.bbox
    assert 0 <= x < r <= doc.width and 0 <= y < b <= doc.height, path
    pixels = np.zeros((doc.height, doc.width, 4), np.int32)
    pixels[y:b, x:r, 3] = 255 if doc.depth == 8 else 32768
    for desc, channel in zip(layer._record.channel_info, layer._channels):
        if int(desc.id) not in (-1, 0, 1, 2):
            continue
        raw = channel.get_data(r - x, b - y, doc.depth, doc.version)
        value = np.frombuffer(raw, 'u1' if doc.depth == 8 else '>u2').reshape(b-y, r-x).astype(np.int32)
        pixels[y:b, x:r, int(desc.id)] = value if doc.depth == 8 else (value + 1) // 2
    return pixels, doc.depth, layer.smart_object.data


def extrude(path):
    doc = PSDImage.open(path)
    layer, = [l for l in doc.descendants() if l.kind == 'smartobject']
    item, = layer.tagged_blocks.get_data(b'SoLd').data[b'filterFX'][b'filterFXList']
    fx = item[b'Fltr']
    assert fx.classID == b'Extr' and int(item[b'filterID']) == 1165522034
    return (fx[b'ExtT'].enum, fx[b'ExtR'].enum, int(fx[b'ExtS']), int(fx[b'ExtD']),
            bool(fx[b'ExtF'].value), bool(fx[b'ExtM'].value), int(fx[b'FlRs']))


def compare(path):
    source, depth, embedded = read(path)
    expected, bits, _ = read(base / 'expected' / path.name)
    assert depth == bits and np.any(source != expected), path.name
    result = {'file': path.name, 'depth': depth}
    block = path.name.startswith('extrude-')
    if block:
        settings = extrude(base / 'expected' / path.name)
        assert settings != extrude(path), path.name
    for folder in ['edited'] + (['returned'] if args.returned else []):
        after, bits, payload = read(base / folder / path.name)
        if block:
            assert extrude(base / folder / path.name) == settings, path.name
        assert bits == depth and payload == embedded, path.name
        assert np.array_equal(after[:, :, 3], expected[:, :, 3]), path.name
        visible = expected[:, :, 3] > 0
        diff = np.abs(after[:, :, :3] - expected[:, :, :3])[visible]
        result[folder] = dict(samples=int(diff.size), changed=int(np.count_nonzero(diff)),
                              maximum=int(diff.max()), mae=float(diff.mean()))
    return result


if args.browser:
    assert extrude(args.browser) == (b'Blks', b'Rndm', 24, 57, True, True, 303620)


report = [compare(f) for f in sorted((base / 'source').glob('*.psd'))]
assert len(report) >= 20
formatted = json.dumps(report, indent=2)
if args.report:
    args.report.write_text(formatted + '\n', encoding='utf-8')
print(formatted)
for row in report:
    for folder in ['edited'] + (['returned'] if args.returned else []):
        metrics = row[folder]
        if row['file'].startswith('wave-'):
            assert metrics['maximum'] <= 3 and metrics['mae'] < .10, row
        elif row['file'].startswith('extrude-'):
            assert metrics['maximum'] <= 35 and metrics['mae'] < .025, row
        else:
            assert metrics['maximum'] == 0, row

blocks = [r for r in report if r['file'].startswith('extrude-')]
if blocks:
    assert len(blocks) == 15
    for folder in ['edited'] + (['returned'] if args.returned else []):
        samples = sum(r[folder]['samples'] for r in blocks)
        assert samples == 2373777
        assert sum(r[folder]['mae'] * r[folder]['samples'] for r in blocks) / samples < .0075
