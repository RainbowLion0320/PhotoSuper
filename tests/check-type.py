"""Check the output of browser.type.js with the independent psd-tools reader."""
from psd_tools import PSDImage

doc = PSDImage.open('output/playwright/type.psd')
types = [layer for layer in doc.descendants() if layer.kind == "type"]
assert len(types) == 6
curve, box = types[-2:]
assert curve.text == 'Alpine'
a, b = curve.typesetting.runs
assert a.text == 'Al' and b.text == 'pine'
assert a.style.font_size == 180 and b.style.font_size == 210
s = curve.engine_dict['StyleRun']['RunArray'][0]['StyleSheet']['StyleSheetData']
assert int(s['Tracking']) == 35 and bool(s['FauxItalic'])
assert [round(float(c) * 255) for c in s['FillColor']['Values']][1:] == [255, 213, 136]
engine = doc.tagged_blocks.get_data(b'Txt2')
matrix = engine['0']['8']['0']
assert len(matrix) == len(types)
for layer in types:
    i = int(layer._data.text_data.get(b'TextIndex', 0))
    obj = engine['1']['1'][i]
    assert layer.text + '\r' == obj['0']['0'].value
    if layer == curve:
        p = matrix[int(obj['1']['0'][0]['0'])]['0']
        assert int(p['2']['0']) == 2
        points = [float(v) for v in p['1']['0']]
        assert len(points) == 8 and points[2] > 335, "path was not dragged"
paragraphs = box.engine_dict['ParagraphRun']['RunArray']
assert len(paragraphs) == 2
assert int(paragraphs[0]['ParagraphSheet']['Properties']['Justification']) == 0
assert int(paragraphs[1]['ParagraphSheet']['Properties']['Justification']) == 1
assert float(paragraphs[1]['ParagraphSheet']['Properties']['SpaceBefore']) == 12
assert float(box._data.warp.get(b'warpValue')) == 25
print('psd-tools verified all six text editors, selected style ranges, changed path, paragraph settings and warp')
