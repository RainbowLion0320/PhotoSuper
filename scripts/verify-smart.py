"""Validate placed content, native descriptors and sharing without PhotoSuper."""
from hashlib import sha256
from io import BytesIO
from zlib import decompress
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage
from verify_linked import asset
logging.disable(logging.CRITICAL)


def match(values, want):
    assert len(values) == len(want)
    assert all(abs(float(x) - float(y)) < 1e-6 for x, y in zip(values, want)), (values,want)


def descriptor(layer):
    for tag in (b'SoLd', b'SoLE'):
        block = layer.tagged_blocks.get_data(tag)
        if block:
            return block.data


def instance(layer):
    return descriptor(layer)[b'placed'].value.rstrip('\0')


def by_id(psd, layer_id):
    return next(l for l in psd.descendants() if l.layer_id == layer_id)


def check(folder, row):
    def read(stage):
        path = folder / row[stage+'File']
        assert path.parent == folder
        return PSDImage.open(path)
    p = read('move')
    records = p._record._get_layer_info().layer_records
    lookup = {id(l._record): l for l in p.descendants()}
    count = linked = filters = 0
    for change in row['changes']:
        layer = lookup[id(records[change['source']])]
        info = descriptor(layer)
        obj = asset(p,layer)
        assert obj.unique_id == change['id']
        if change.get('digest'):
            assert sha256(obj.data).hexdigest() == change['digest']
        if change.get('external'):
            assert obj.kind == 'external'
            linked += 1
        if info is not None:
            assert instance(layer) == change.get('placed')
            match(info[b'Trnf'], change['transform'])
            if change.get('quad'):
                match(info[b'nonAffineTransform'], change['quad'])
            if change.get('filters') is not None:
                items = info[b'filterFX'][b'filterFXList']
                assert len(items) == change['filters']
                filters += len(items)
        if obj.transform_box:
            match(obj.transform_box, change['transform'])
        count += 1

    q = read('copy')
    a, b = [by_id(q, row[k]) for k in ('shared', 'separate')]
    first, second = asset(q,a), asset(q,b)
    assert first.unique_id == row['changes'][0]['id']
    assert second.unique_id == row['originalId'] != first.unique_id
    if descriptor(a) is not None:
        assert instance(a) != instance(b)
        assert instance(a) != row['changes'][0].get('placed')
    assert first.kind == second.kind
    if first.kind == 'data':
        assert first.data == second.data

    r = read('replace')
    assert p.size == q.size == r.size
    assert p.depth == q.depth == r.depth
    assert p._record.header.version == q._record.header.version == r._record.header.version
    old, new = [asset(r,by_id(r, row[k])) for k in ('shared', 'separate')]
    assert old.unique_id == first.unique_id
    assert new.unique_id == second.unique_id
    if old.kind == 'data':
        assert old.data == first.data
    assert new.kind == 'data' and new.filename == '替换内容.psb'
    assert sha256(new.data).hexdigest() == row['digest']
    content = PSDImage.open(BytesIO(new.data))
    assert content._record.header.version == 2 and content.size == (48,36)
    assert content[1].kind == 'shape' and content[2].text == 'Pro'
    info = descriptor(by_id(r,row['separate']))
    effects = {e.uuid:e for e in r.tagged_blocks.get_data(b'FEid')}
    cache = effects[instance(by_id(r, row['separate']))]
    assert cache.rectangle == (2,2,37,48)
    assert cache.depth == r.depth
    assert len(cache.channels) == 26
    assert cache.extra.is_written and cache.extra.compression == 2
    assert tuple(cache.extra.rectangle) == (0,0,r.height,r.width)
    assert len(decompress(cache.extra.data)) == r.width*r.height*cache.depth//8
    assert len(decompress(cache.channels[25].data)) == 46*35*cache.depth//8
    if row['changes'][0].get('filters'):
        for candidate in (a,b):
            assert any(e.uuid == instance(candidate) for e in q.tagged_blocks.get_data(b'FEid'))
    match(info[b'nonAffineTransform'], [2,2,48,5,44,37,3,32])
    blur, usm = info[b'filterFX'][b'filterFXList']
    assert blur[b'Fltr'].classID == b'GsnB' and blur[b'Fltr'][b'Rds '] == 2.7
    assert usm[b'Fltr'].classID == b'UnsM' and usm[b'Fltr'][b'Amnt'] == 145
    assert usm[b'blendOptions'][b'Opct'] == 65 and usm[b'blendOptions'][b'Md  '].enum == b'Lmns'
    return dict(placements=count, links=linked, filters=filters, individual=getattr(first,'individual',False))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Python assertions are required')
    folder, rows = map(Path, sys.argv[1:3])
    for line in rows.read_text().splitlines():
        row = json.loads(line)
        if row.get('count') == 0:
            continue
        result = {'file': row['file'], 'count': row.get('count')}
        try:
            result.update(check(folder,row))
            result['ok'] = True
        except Exception as error:
            import traceback
            result['error'] = repr(error)[:180] + ' line ' + str(traceback.extract_tb(error.__traceback__)[-1].lineno)
        print(json.dumps(result, ensure_ascii=False))
