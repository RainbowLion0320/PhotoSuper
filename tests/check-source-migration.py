"""Check synthetic native > PhotoSuper > native layers using an independent PSD reader."""
import argparse
import hashlib
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
# This version of psd-tools cannot decode the modern measurement-scale resource.
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('root', type=Path)
parser.add_argument('--browser', action='store_true', help='require browser and browser-return results too')
parser.add_argument('--report', type=Path)
args = parser.parse_args()
base = args.root
titles = {'Heading': 'Nord 27', 'Note': 'Local notes', 'Body': 'First edition.\rStudio 27.'}


def raw_plane(layer, index):
    channel = layer._channels[[x.id for x in layer._record.channel_info].index(index)]
    doc = layer._psd
    raw = channel.get_data(layer.width, layer.height, doc.depth, doc.version)
    return np.frombuffer(raw, dtype={8: 'u1', 16: '>u2', 32: '>f4'}[doc.depth]).reshape(layer.height, layer.width)


def alpha(layer):
    plane = np.zeros((356, 558))
    x, y, u, v = layer.bbox
    plane[y:v, x:u] = raw_plane(layer, -1) / {8: 255, 16: 65535, 32: 1}[layer._psd.depth]
    assert np.isfinite(plane).all() and plane.sum() > 0
    return plane


def details(path):
    doc = PSDImage.open(path)
    assert doc.size == (558, 356)
    layers = {l.name: l for l in doc.descendants()}
    assert len(layers) == 11 and layers['Cut'].clipping and layers['Tile'].has_mask()
    assert all(layers[x].parent.name == 'Labels' for x in titles)
    shared = [(l.smart_object.unique_id, hashlib.sha256(l.smart_object.data).hexdigest())
              for l in layers.values() if l.kind == 'smartobject']
    assert len(shared) == 2 and len(set(shared)) == 1
    colors = {}
    for key in titles:
        layer = layers[key]
        assert layer.kind == 'type'
        runs = layer.engine_dict['StyleRun']['RunArray']
        paint = runs[0]['StyleSheet']['StyleSheetData']['FillColor']
        colors[key] = [int(paint['Type'])] + list(map(float, paint['Values']))
    return doc.depth, int(doc.color_mode), layers, shared[0], colors


results = []
names = ['RGB8-72.psd', 'RGB16-300.psb', 'CMYK8-300.psd', 'CMYK16-72.psb',
         'GRAYSCALE8-72.psd', 'GRAYSCALE16-300.psb', 'LAB8-300.psd', 'LAB16-72.psb', 'RGB32-72.psd']
for name in names:
    stem = Path(name).stem
    depth, mode, start, asset, colors = details(base / 'source' / name)
    assert str(depth) in stem.split('-')[0]
    _, _, expected, _, native_colors = details(base / 'expected' / (stem + '.psd'))
    for key, text in titles.items():
        assert start[key].text != text and expected[key].text == text
    for job in (['edited', 'browser'] if args.browser else ['edited']):
        record = {'name': name, 'route': job, 'depth': depth, 'colors': colors, 'embeddedHash': asset[1]}
        for folder, filename, stage in [(job, name, 0), (job + '-return', stem + '.psd', 1),
                                         (job + '-return', stem + '-native.psd', 2)]:
            new_depth, new_mode, layers, smart, current = details(base / folder / filename)
            assert (new_depth, new_mode, smart) == (depth, mode, asset), (folder, filename)
            # Re-editing a Lab string in Photoshop itself can quantize b* once.
            # Demand exact source colors through the first return, then compare
            # the retyped paragraph to the independently edited native control.
            control = {**colors, 'Body': native_colors['Body']} if stage == 2 else colors
            assert current == control, (folder, filename, current, control)
            if stage == 2 and current != colors:
                record['nativeRetypeColor'] = current['Body']
            for key, text in titles.items():
                if stage == 2 and key == 'Body':
                    text = 'Adobe edits\rStage 2.'
                assert layers[key].text == text, (folder, filename, key, layers[key].text)
            target = start if job == 'browser' else expected
            assert layers['Seal copy'].bbox == target['Seal copy'].bbox, (folder, filename)
            assert ('Light' if job == 'browser' else 'Screen 映照') in layers
            if not stage:
                assert (layers['Heading']._psd.version == 2) == name.endswith('.psb')
                # Record measured rendering differences separately from structural correctness.
                record['relativeAlphaError'] = {}
                for key in titles:
                    our = alpha(layers[key])
                    ref = alpha(expected[key])
                    record['relativeAlphaError'][key] = float(np.abs(our - ref).sum() / ref.sum())
        print(job, name, ' / '.join('%s %.2f%%' % (k, v * 100) for k, v in record['relativeAlphaError'].items()))
        results.append(record)
print(len(results), 'edited and reopened documents,', 3 * len(results), 'editable text layers')
if args.report:
    args.report.write_text(json.dumps(results, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
