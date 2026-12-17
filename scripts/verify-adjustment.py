"""Read the changed adjustment parameters and each layer stream independently."""
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def inspect_adjustment(change, before, after):
    key = change["key"]
    code = key.encode("ascii")
    target = after.tagged_blocks.get_data(code)
    expected = change['value']
    if key == 'curv':
        index = change['index']
        assert bool(target.is_map) == change['pencil']
        if target.version == 1:
            assert target.count_map & (1 << index)
            position = (target.count_map & ((1 << index)-1)).bit_count()
        else:
            position = index
        row = target.data[position]
        if change['pencil']:
            assert list(row) == [159 if x == 113 else x for x in range(256)]
        else:
            assert row == [(3, 0), (159, 113), (252, 255)]
        if target.extra:
            assert next(t.points for t in target.extra if t.channel_id == index) == row
        return
    if key == 'levl':
        i = change['index']
        assert target[i].gamma == round(expected * 100)
        src = before.tagged_blocks.get_data(code)
        assert all(a.tobytes() == b.tobytes() for j, (a, b) in enumerate(zip(src, target)) if j != i)
        assert src[i].tobytes()[:8] == target[i].tobytes()[:8]
        return
    check = {
        'brit': lambda t: t.brightness,
        'expA': lambda t: t.exposure,
        'hue2': lambda t: t.master[2],
        'vibA': lambda t: t[b'vibrance'].value,
        'blnc': lambda t: t.midtones[0],
        'blwh': lambda t: t[b'Rd  '].value,
        'phfl': lambda t: t.density / 100,
        'grdm': lambda t: t.is_reversed,
        'clrL': lambda t: t[b'Dthr'].value,
        'thrs': lambda t: t,
        'post': lambda t: t,
        'mixr': lambda t: t.data[4],
        'selc': lambda t: t.data[1][3],
        'nvrt': lambda t: after.opacity,
    }[key]
    result = check(target)
    assert result == expected, (key, result, expected)
    if key == 'brit' and b'CgEd' in after.tagged_blocks:
        assert after.tagged_blocks.get_data(b'CgEd')[b'Brgh'].value == expected
    if key == 'hue2':
        assert before.tagged_blocks.get_data(code).unknown == target.unknown


def verify(row, folder):
    assert row.get('ok'), row.get('error')
    source = PSDImage.open(row['file'])
    before = source._record._get_layer_info()
    n, records, pencil, fields = 0, 0, 0, 0
    for output in row['outputs']:
        assert Path(output['name']).name == output['name']
        target = PSDImage.open(folder / output['name'])
        assert (source.size, source.depth, source.version) == (target.size, target.depth, target.version)
        after = target._record._get_layer_info()
        assert len(before.layer_records) == len(after.layer_records)
        for a, b in zip(before.channel_image_data, after.channel_image_data):
            assert [(p.compression, p.data) for p in a] == [(p.compression, p.data) for p in b]
            n += len(a)
        assert len({e['record'] for e in output['edits']}) == len(output['edits'])
        for e in output['edits']:
            i = e['record']
            inspect_adjustment(e, before.layer_records[i], after.layer_records[i])
            records += 1
            pencil += int(e.get('pencil', False))
        fields += output['fields']
    return {'ok': True, 'outputs': len(row['outputs']), 'planes': n, 'records': records,
            'pencil': pencil, 'fields': fields}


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
