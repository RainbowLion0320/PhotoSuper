"""Read vector-roundtrip.js outputs with an independent decoder."""
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage
logging.disable(logging.CRITICAL)


def check(folder, row):
    a, b = [folder / row[k + 'File'] for k in ('paint', 'path')]
    assert a.parent == b.parent == folder
    p, q = PSDImage.open(a), PSDImage.open(b)
    assert p.size == q.size and p.depth == q.depth
    assert p._record.image_data.data == q._record.image_data.data
    paths = q.tagged_blocks.get_data(b'pths')[b'pathList']
    assert paths[-1][b'pathUnicodeName'].value.rstrip('\0') == '外轮廓 🎨'
    assert q.image_resources[2000 + len(paths) - 1].name == q.image_resources.get_data(2999)
    assert p._record.header.version == q._record.header.version
    layers = list(q.descendants())
    counts = {'fill': 0, 'stroke': 0, 'mask': 0}
    for change in row['changes']:
        layer_id = change['id']
        targets = [l for l in layers if l.layer_id == (layer_id if layer_id is not None else -1)]
        if len(targets) != 1:
            # Source indices include the hidden type-3 folder dividers.
            records = q._record._get_layer_info().layer_records
            layer = next(l for l in layers if l._record is records[change['source']])
        else:
            layer = targets[0]
        if change.get('paths') is not None:
            assert len(layer.vector_mask.paths) == change['paths'], 'path count'
        if change['fill']:
            tag = layer.tagged_blocks.get_data(b'vscg') or layer.tagged_blocks.get_data(b'SoCo')
            val = tag[b'Clr ']
            color = tuple(round(float(val[k])) for k in (b'Rd  ', b'Grn ', b'Bl  '))
            assert color == (81, 188, 128), color
            counts['fill'] += 1
        else:
            assert layer.has_vector_mask()
            counts['mask'] += 1
        if change['stroke']:
            assert layer.stroke.enabled and abs(layer.stroke.line_width - 2.25) < 0.0001
            counts['stroke'] += 1
    return counts


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError("Python assertions are required")
    folder, rows = map(Path, sys.argv[1:3])
    for line in rows.read_text().splitlines():
        row = json.loads(line)
        if row.get('count') == 0:
            continue
        result = {'file': row['file'], 'count': row.get('count')}
        try:
            result.update(check(folder, row))
            result['ok'] = True
        except Exception as error:
            result['error'] = repr(error)
        print(json.dumps(result, ensure_ascii=False))
