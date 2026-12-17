"""Independent readback of native Photoshop variable resources and targets."""
import argparse
import json
import re
import struct
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from zlib import crc32

from psd_tools import PSDImage


def template(d):
    resources = d.image_resources
    assert resources[7000].signature == resources[7001].signature == b'MeSa'
    fields = ET.fromstring(resources.get_data(7000))
    assert fields.tag == '{http://ns.adobe.com/Variables/1.0/}variableSets'
    bindings = []
    by_id = {l.layer_id: l for l in d.descendants()}
    for el in fields[0][0]:
        opts = el.attrib
        layer_id = int(re.fullmatch(r"id\('(\d+)'\)", opts['docRef']).group(1))
        assert layer_id in by_id
        bindings.append((opts['varName'], opts['trait'], by_id[layer_id], opts))
    data = ET.fromstring(resources.get_data(7001))
    result = {}
    for row in data:
        name = row.attrib['dataSetName']
        assert name not in result and row.tag == 'sampleDataSet'
        values = {el.tag: el.text or '' for el in row}
        assert set(values) == {b[0] for b in bindings}
        result[name] = values
    return bindings, result


def check_text(d, values):
    for name, kind, layer, opts in template(d)[0]:
        value = values[name]
        if kind == 'visibility':
            assert layer.visible == (value == 'true')
        if kind == 'textcontent':
            assert layer.kind == 'type'
            assert layer.text.replace('\r', '\n') == value
        if kind == 'fileref':
            assert layer.kind == 'pixel'
            assert opts['placementMethod'] in ['fit', 'fill', 'ratio', 'conform']


def fixture(folder, web, mac):
    original = PSDImage.open(folder / 'variables.psd')
    bindings, rows = template(original)
    assert len(bindings) == 4 and list(rows) == ['Porto', 'Nara', 'Ushuaia']
    saved = PSDImage.open(folder / 'variables-all.psd')
    assert all(original.image_resources.get_data(i) == saved.image_resources.get_data(i) for i in [7000, 7001])
    check_text(saved, rows['Nara'])
    if mac:
        native = PSDImage.open(mac)
        assert template(native)[1] == rows
        check_text(native, rows['Nara'])
    names = [('variables-psb.zip', 2)]
    if web:
        names.append(('variables-web.zip', 1))
        page = PSDImage.open(folder / 'variables-web.psd')
        row = template(page)[1]['Ushuaia']
        assert row['Place'] == 'Patagonia'
        check_text(page, row)
    for file, version in names:
        with ZipFile(folder / file) as z:
            manifest = json.loads(z.read('report.json'))
            assert manifest['keep'] == 'current'
            assert len(manifest['files']) == 3
            assert z.read('index.png').startswith(b'\x89PNG')
            for entry, (name, data) in zip(manifest['files'], rows.items(), strict=True):
                result = PSDImage.open(BytesIO(z.read(entry['name'])))
                assert result.version == version
                bound, out = template(result)
                if file == 'variables-web.zip' and name == 'Ushuaia':
                    data = {**data, 'Place': 'Patagonia'}
                    note, = entry['textLayout']
                    assert note['name'] == 'Place' and note['limit'] == 159
                    text, = [l for k, t, l, a in bound if k == 'Place']
                    assert 0.4 <= note['scale'] < 1
                    assert text.transform == (note['scale'], 0, 0, note['scale'], 19, 168)
                    assert text.width <= 166
                assert out == {name: data}
                check_text(result, data)
                image, = [l for k, t, l, a in bound if t == 'fileref']
                assert image.bbox == (222, 16, 504, 264)
                assert image.topil().getbbox()
    print('Read synthetic templates and', len(names) * 3, 'layered variants.')


def originals(paths, folder):
    total = count = swapped = 0
    for i, path in enumerate(paths):
        d = PSDImage.open(path)
        a = PSDImage.open(folder / f'{i}-apply.psd')
        b = PSDImage.open(folder / f'{i}-edit.psb')
        assert a.version == 1 and b.version == 2
        bindings, rows = template(d)
        total += len(bindings)
        count += len(rows)
        assert all(d.image_resources.get_data(k) == a.image_resources.get_data(k) for k in [7000, 7001])
        check_text(a, next(iter(rows.values())))
        new_bindings, new_rows = template(b)
        assert len(new_rows) == len(rows) + 1 and len(new_bindings) == len(bindings)
        assert new_rows['PhotoSuper']['MyTitle'] == 'Météo 3/21\n晴 <x> & "test"'
        first = next(name for name, t, *_ in bindings if t == 'textcontent')
        for name, row in rows.items():
            assert {('MyTitle' if k == first else k): v for k, v in row.items()} == new_rows[name]
        layers = {l.layer_id: l for l in a.descendants()}
        for _, kind, l, attrs in bindings:
            if kind != 'fileref':
                continue
            changed = layers[l.layer_id]
            expected = {4: (0, 109, 1920, 971), 246: (-697, 0, 3578, 1920),
                        276: (-1233, -1, 4113, 2400), 273: (0, -3, 2880, 1920)}
            assert expected[l.layer_id] == changed.bbox
            assert changed.clipping == l.clipping and changed.visible == l.visible
            # This synthetic colour is already in the target space. An ICC
            # display transform here would change the sample being checked.
            assert a.image_resources.get_data(1039) == d.image_resources.get_data(1039)
            assert changed.topil(apply_icc=False).getpixel((0, 0))[:3] == (127, 50, 95)
            swapped += 1
        if 4989 in a.image_resources:
            p = a.image_resources.get_data(4989)
            assert p.startswith(b'PsVF\0PhotoSuper\0')
            assert struct.unpack_from('>II', p, 16) == (1, crc32(p[24:]))
            assert a.image_resources.get_data(4989) == b.image_resources.get_data(4989)
    print(len(paths), 'Photoshop masters,', total, 'bindings,', count, 'rows,', swapped, 'replacement layers.')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--folder', type=Path, default=Path('output/playwright'))
    ap.add_argument('--web', action='store_true')
    ap.add_argument('--mac', type=Path)
    ap.add_argument('--proof', type=Path)
    ap.add_argument('inputs', type=Path, nargs='*')
    args = ap.parse_args()
    fixture(args.folder, args.web, args.mac)
    if args.inputs:
        originals(args.inputs, args.proof)
