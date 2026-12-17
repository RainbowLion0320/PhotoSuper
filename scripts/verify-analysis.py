"""Independently parse annotation, count, sampler and measurement log records."""
import json
import logging
import struct
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def verify(row, folder):
    assert row.get('ok'), row.get('error')
    assert Path(row['name']).name == row['name']
    source = PSDImage.open(row['file'])
    target = PSDImage.open(folder / row['name'])
    assert (source.size, source.depth, source.version) == (target.size, target.depth, target.version)
    x, y = row['x'], row['y']
    notes = target.tagged_blocks.get_data(b'Anno')
    assert len(notes) == row['notes'] + 1
    note = notes[-1]
    assert note.kind == b'txtA' and note.marker == b'txtC'
    assert note.data.decode('utf-16') == '图层检查\rProof'
    assert note.author == 'Lin' and note.name == 'Review'
    assert note.icon_location == [y, x, y + 20, x + 16]
    if row['notes']:
        original = source.tagged_blocks.get_data(b'Anno')
        for i, old in enumerate(original):
            assert old.tobytes() == notes[i].tobytes()
    groups = target.image_resources.get_data(1080)[b'countGroupList']
    assert len(groups) == row['groups'] + 1
    if row['groups']:
        original = source.image_resources.get_data(1080)[b'countGroupList']
        for i, old in enumerate(original):
            assert old == groups[i]
    group = groups[-1]
    assert group[b'Nm  '].value.rstrip('\x00') == '检查'
    assert (group[b'Rd  '], group[b'Grn '], group[b'Bl  ']) == (61, 210, 255)
    assert (group[b'Rds '], group[b'fontSize'], bool(group[b'Vsbl'])) == (3, 14, True)
    markers = group[b'countObjectList']
    assert len(markers) == 2
    assert [(p[b'X   '], p[b'Y   ']) for p in markers] == [(x + .5, y + .5), (.5, .5)]
    sample = target.image_resources.get_data(1073)
    assert struct.unpack('>IIHffhh', sample) == (3, 1, 14, y + .5, x + .5, -1, 8)
    data = [target.image_resources.get_data(k) for k in target.image_resources if 4000 <= k < 5000]
    magic = b'PsML\0PhotoSuper\0'
    logs = [json.loads(d[len(magic):]) for d in data if isinstance(d, bytes) and d.startswith(magic)]
    assert len(logs) == 1 and logs[0]['log'][-1]['row']['length'] == 10
    assert logs[0]['scale'] == {'pixels': 10, 'length': 2, 'units': 'mm'}
    assert source._record.image_data.data == target._record.image_data.data
    left, right = list(source.descendants()), list(target.descendants())
    assert len(left) == len(right)
    n = 0
    for a, b in zip(left, right):
        assert (a.name, a.kind, a.layer_id) == (b.name, b.kind, b.layer_id)
        assert [(p.compression, p.data) for p in a._channels] == [(p.compression, p.data) for p in b._channels]
        n += len(a._channels)
    return {'ok': True, 'layers': len(left), 'planes': n, 'large': target.version == 2, 'notes': len(notes),
            'markers': sum(len(g[b'countObjectList']) for g in groups)}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        try:
            result = verify(item, root)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': item['file'], **result}))
