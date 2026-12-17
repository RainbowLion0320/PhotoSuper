"""Verify type-roundtrip.js outputs using psd-tools, including both text records."""
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def text_layers(doc):
    return [l for l in doc.descendants() if l.kind == 'type']


def verify_layers(doc):
    layers = text_layers(doc)
    for layer in layers:
        expected = layer.text + '\r'
        assert layer.engine_dict['Editor']['Text'].value == expected, 'descriptor vs local text'
        units = len(expected.encode('utf-16-be')) // 2
        for name in ('StyleRun', 'ParagraphRun'):
            runs = layer.engine_dict[name]
            assert len(runs['RunArray']) == len(runs['RunLengthArray']), name
            assert sum(int(n) for n in runs['RunLengthArray']) == units, name + ' lengths'
    engine = doc.tagged_blocks.get_data(b'Txt2')
    if engine is None:
        return
    modern = '1' in engine
    editors = engine['1']['1'] if modern else engine['DocumentObjects']['TextObjects']
    frames = engine['0']['8']['0'] if modern else engine['DocumentResources']['TextFrameSet']['Resources']
    assert len(editors) == len(frames) == len(layers), 'global count'
    used = set()
    for l in layers:
        i = int(l._data.text_data.get(b'TextIndex', 0))
        editor = editors[i]
        model = editor['0' if modern else 'Model']
        assert model['0' if modern else 'Text'].value == l.text + '\r', 'local vs global text'
        frame = int(editor['1']['0'][0]['0'] if modern else editor['View']['Frames'][0]['Resource'])
        assert frame not in used and 0 <= frame < len(frames), 'unique frame'
        used.add(frame)
        if l.text == '新增 Path':
            pts = frames[frame]['0']['1']['0'] if modern else frames[frame]['Resource']['Bezier']['Points']
            assert tuple(float(x) for x in pts) == (0, 0, 20, -36, 260, -36, 320, 0), 'path'
        if l.text.endswith(' 校样🎨'):
            chars = model['6']['0'] if modern else model['StyleRun']['RunArray']
            style = chars[-1]['0']['0']['6'] if modern else chars[-1]['RunData']['StyleSheet']['Features']
            assert float(style['1' if modern else 'FontSize']) == 21.0, 'global size'
            assert bool(style['2' if modern else 'FauxBold']), 'global bold'
            color = style['53']['0']['1'] if modern else style['FillColor']['Color']['Values']
            assert [round(float(c) * 255) for c in color][1:] == [227, 93, 119], 'global fill'


def check(folder, row, op, original):
    name = row[op + 'File']
    assert Path(name).name == name, 'file name'
    doc = PSDImage.open(folder / name)
    verify_layers(doc)
    assert doc.size == original.size and doc.depth == original.depth
    assert doc._record.header.version == original._record.header.version
    if row['hasGlobal'] or op == 'membership':
        assert b'Txt2' in doc.tagged_blocks, 'global text missing'
    old, new = text_layers(original), text_layers(doc)
    assert len(old) == len(new) == row['count']
    if op == 'style':
        for a, b in zip(old, new):
            assert a.layer_id == b.layer_id, 'layer id'
            assert b.text == a.text + ' 校样🎨', 'edited text'
            style = b.engine_dict['StyleRun']['RunArray'][-1]['StyleSheet']['StyleSheetData']
            assert float(style['FontSize']) == 21.0 and bool(style['FauxBold']), 'size or bold'
            assert [round(float(c) * 255) for c in style['FillColor']['Values']][1:] == [227, 93, 119], 'fill'
    else:
        old.pop(row['removed'])
        assert new.pop().text == '新增 Path', 'new layer'
        for a, b in zip(old, new):
            assert a.text == b.text and a.layer_id == b.layer_id, 'untouched layer'
            assert len(a._channels) == len(b._channels)
            assert all(x.data == y.data for x, y in zip(a._channels, b._channels)), 'untouched pixels'


def main():
    if not __debug__:
        raise RuntimeError("Python assertions are required")
    folder, rows = map(Path, sys.argv[1:3])
    for line in rows.read_text().splitlines():
        row = json.loads(line)
        if row.get('count') == 0:
            continue
        result = {'file': row['file'], 'count': row.get('count')}
        try:
            doc = PSDImage.open(row['file'])
            for op in ('style', 'membership'):
                check(folder, row, op, doc)
                result[op] = True
        except Exception as error:
            result['error'] = repr(error)
        print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
