"""Check output of browser.analysis.js with independent descriptor and path readers."""
import csv
import json
import struct
from pathlib import Path

from psd_tools import PSDImage


def table(path):
    with path.open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


if not __debug__:
    raise RuntimeError('Enable assertions')
here = Path('output/playwright')
image = PSDImage.open(here / 'analysis.psd')
notes = image.tagged_blocks.get_data(b'Anno')
assert len(notes) == 2
assert notes[0].author == 'Lin'
assert [n.data.decode('utf-16') for n in notes] == ['检查峰顶的高光\r输出前请保留分层。', '调整云层对比度']
assert abs(notes[0].icon_location[1] / image.width - .31) < .005
groups = image.image_resources.get_data(1080)[b'countGroupList']
assert [len(g[b'countObjectList']) for g in groups] == [3, 1]
assert groups[0][b'Nm  '].value.rstrip('\0') == '峰顶'
assert abs(float(groups[0][b'countObjectList'][0][b'X   ']) / image.width - .3) < .005
samples = image.image_resources.get_data(1073)
assert struct.unpack_from('>II', samples) == (3, 2)
length, y, x, color, depth = struct.unpack_from('>Hffhh', samples, 22)
assert (length, color, depth) == (14, -1, 8)
assert abs(x / image.width - .38) < .005
assert abs(y / image.height - .55) < .005
data = image.image_resources.get_data(4999)
magic = b'PsML\0PhotoSuper\0'
assert data.startswith(magic)
doc = json.loads(data[len(magic):])
assert doc['scale']['units'] == 'm'
assert len(doc['ruler']) == 3
assert len(doc['log']) == 3
assert doc['log'][0]['row']['length'] == 250
assert doc['log'][1]['row']['count'] == 3
assert sum(doc['log'][2]['row']['histogram']) == image.width * image.height
group = image[-1]
assert group.is_group() and len(group) == 2
shape, label = group
assert shape.kind == 'shape' and label.kind == 'type' and label.text == '100 m'
x0, y0, x1, y1 = shape.vector_mask.bbox
assert abs((x1 - x0) * image.width - doc['scale']['pixels'] * 100 / 250) < .001
log = table(here / 'analysis-log.csv')
assert [line['type'] for line in log] == ['ruler', 'count', 'selection']
subset = table(here / 'analysis-subset.csv')
assert len(subset) == 1 and subset[0]['label'] == log[0]['label'] == '山脊 · 示意'
assert sum(int(log[2][f'histogram_{i}']) for i in range(256)) == image.width * image.height
print('2 notes, 4 count points, 2 samplers, 3 measurements, calibrated vector bar and editable caption verified')
