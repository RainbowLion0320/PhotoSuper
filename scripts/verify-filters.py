"""Independently audit smart-filter stack edits and premultiplied layer colors."""
import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage
from psd_tools.compression import decompress

logging.disable(logging.CRITICAL)


def plane(channel, rect):
    y, x, b, r = rect
    # FEid uses four bytes per row count in both PSD and PSB.
    raw = decompress(channel.data, channel.compression, r-x, b-y, 8, 2)
    return np.frombuffer(raw, np.uint8).reshape(b-y, r-x)


def background(a, bg):
    return (a[:, :, :3]-bg)*a[:, :, 3:] + bg


def placed(layer, shape):
    data = layer.numpy()
    if data.shape[-1] == 3:
        data = np.dstack([data, np.ones(data.shape[:2], np.float32)])
    out = np.zeros((*shape, 4), np.float32)
    x, y, r, b = layer.bbox
    i, j = max(x, 0), max(y, 0)
    out[j:b, i:r] = data[j-y:j-y+min(b, shape[0])-j, i-x:i-x+min(r, shape[1])-i]
    return out


def compare(actual, before, reference, weight):
    delta = max(float(np.max(np.abs(
        background(actual, v) - (background(before, v)*(1-weight) + background(reference, v)*weight)
    ))) for v in (0, 1))
    assert delta*255 <= 1.01, delta*255
    return delta*255


def detail(layer):
    for key in (b'SoLd', b'SoLE'):
        record = layer.tagged_blocks.get_data(key)
        if record:
            return record.data
    raise AssertionError('missing smart object')


def check(folder, row):
    def read(stage):
        path = folder / row[stage]
        assert path.parent == folder
        return PSDImage.open(path)
    docs = [PSDImage.open(row['file']), read('stack'), read('split'), read('blend')]
    source = docs[0]
    assert all(q.size == source.size and q.depth == 8 and q.color_mode == 3 for q in docs)
    maps = [{id(k._record): k for k in q.descendants()} for q in docs]
    effects = [{e.uuid: e for e in q.tagged_blocks.get_data(b'FEid')} for q in docs]
    assert source._record.image_data.data == docs[1]._record.image_data.data
    size = source.height, source.width
    peak = 0
    blends = planes = 0
    for change in row['changes']:
        layers = [lookup[id(q._record._get_layer_info().layer_records[change['source']])]
                  for q, lookup in zip(docs, maps)]
        original, toggle, split, blend = layers
        config = [detail(l) for l in layers]
        identifier = config[0][b'placed'].value.rstrip('\0')
        assert all(d[b'placed'].value.rstrip('\0') == identifier for d in config)
        data = [d[b'filterFX'] for d in config]
        assert all(len(f[b'filterFXList']) == change['count'] for f in data)
        def signature(fx):
            return [(str(item.get(b'filterID')), str(item.get(b'Nm  ')),
                     item[b'Fltr'].tobytes() if b'Fltr' in item else None)
                    for item in fx[b'filterFXList']]
        assert all(signature(f) == signature(data[0]) for f in data[1:])
        assert data[1][b'enab'] and bool(data[1][b'filterMaskLinked']) == change['linked']
        assert original.bbox == toggle.bbox
        assert [(c.compression, c.data) for c in original._channels] == [
            (c.compression, c.data) for c in toggle._channels]
        caches = [m[identifier] for m in effects]
        initial = caches[0]
        assert tuple(initial.rectangle) == (0, 0, *size)
        for key in (0, 1, 2, 25):
            for cache in caches[1:]:
                assert cache.channels[key].compression == initial.channels[key].compression
                assert cache.channels[key].data == initial.channels[key].data
                planes += 1
        samples = [plane(initial.channels[i], initial.rectangle) for i in (0, 1, 2, 25)]
        before = np.dstack(samples).astype(np.float32)/255
        reference = placed(original, size)
        initial_mask = plane(initial.extra, initial.extra.rectangle)
        assert np.all(initial_mask == 255)
        mask = plane(caches[2].extra, caches[2].extra.rectangle)
        assert mask.shape == size
        middle = (size[1]+1)//2
        assert not np.any(mask[:, :middle]) and np.all(mask[:, middle:] == 255)
        peak = max(peak, compare(placed(split, size), before, reference, mask[:, :, None]/255.0))
        if 'index' in change:
            i = change['index']
            old = data[0][b'filterFXList'][i][b'blendOptions']
            new = data[3][b'filterFXList'][i][b'blendOptions']
            assert old[b'Md  '].enum == new[b'Md  '].enum == b'Nrml'
            assert float(new[b'Opct']) == change['opacity']*100 == float(old[b'Opct'])*.5
            peak = max(peak, compare(placed(blend, size), before, reference, .5))
            blends += 1
    return dict(ok=True, layers=len(row['changes']), blends=blends, planes=planes, maxError=peak)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Python assertions are required')
    folder, rows = map(Path, sys.argv[1:3])
    for line in rows.read_text().splitlines():
        record = json.loads(line)
        if not record.get('changes') and not record.get('error'):
            continue
        result = {'file': record['file']}
        try:
            assert record.get('ok'), record.get('error')
            result.update(check(folder, record))
        except Exception as error:
            import traceback
            result.update(ok=False, error=repr(error), where=traceback.format_exc(limit=2))
        print(json.dumps(result))
