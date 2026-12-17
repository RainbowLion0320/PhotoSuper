"""Cross-check native style values and original channel streams with psd-tools."""
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage
from psd_tools.psd.descriptor import List

logging.disable(logging.CRITICAL)


def effects(record):
    blocks = record.tagged_blocks
    for key in [b'lfx2', b'lmfx', b'lfxs']:
        if key in blocks:
            return blocks.get_data(key)
    raise AssertionError('missing modern effects record')


def verify(row, folder):
    assert row.get('ok'), row.get('error')
    assert Path(row['name']).name == row['name']
    source = PSDImage.open(row['file'])
    target = PSDImage.open(folder / row['name'])
    assert (source.size, source.depth, source.version) == (target.size, target.depth, target.version)
    before = source._record._get_layer_info()
    after = target._record._get_layer_info()
    assert len(before.layer_records) == len(after.layer_records)
    n = 0
    for a, b in zip(before.channel_image_data, after.channel_image_data):
        assert [(p.compression, p.data) for p in a] == [(p.compression, p.data) for p in b]
        n += len(a)
    assert len({e['record'] for e in row['edits']}) == len(row['edits'])
    singles, lists, masters = 0, 0, 0
    for e in row['edits']:
        i = e['record']
        a, b = effects(before.layer_records[i]), effects(after.layer_records[i])
        field = e['field'].encode('ascii')
        for key in a:
            if key != field:
                assert a[key].tobytes() == b[key].tobytes(), (i, key)
        if field == b'masterFXSwitch':
            assert bool(b[field]) == e['value'] and bool(a[field]) != bool(b[field])
            masters += 1
        else:
            if isinstance(a[field], List):
                old, new = a[field], b[field]
                lists += 1
            else:
                old, new = [a[field]], [b[field]]
                singles += 1
            assert len(old) == len(new)
            prop = e['prop'].encode('ascii')
            for j, (x, y) in enumerate(zip(old, new)):
                for key in x:
                    if key != prop or j != e['index']:
                        assert x[key].tobytes() == y[key].tobytes(), (i, field, key)
            actual = float(new[e['index']][prop].value) / 100
            assert abs(actual - e['value']) < 1e-9
    return {'ok': True, 'layers': len(before.layer_records), 'planes': n, 'singles': singles,
            'lists': lists, 'masters': masters, 'styles': len(row['edits']), 'fields': row['fields']}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        if item.get('skip'):
            continue
        try:
            result = verify(item, root)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': item['file'], **result}))
