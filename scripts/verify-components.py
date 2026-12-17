"""Read component-roundtrip.js output independently and check every affected layer sample."""
from pathlib import Path
import logging
import json
import sys
from psd_tools import PSDImage
import numpy as np

logging.disable(logging.CRITICAL)


def arrays(layer, p):
    return {entry.id: channel for entry, channel in zip(layer._record.channel_info, layer._channels)}


def samples(channel, layer, p):
    if channel is None:
        return None
    raw = channel.get_data(layer.width, layer.height, p.depth, p.version)
    return np.frombuffer(raw, dtype={8: 'u1', 16: '>u2', 32: '>f4'}[p.depth]).reshape(layer.height, layer.width)


def check(row, root):
    if row.get('skipped'):
        return {'skipped': row['skipped']}
    if row.get('error'):
        raise ValueError(row['error'])
    assert Path(row['name']).name == row['name']
    a = PSDImage.open(row['file'])
    b = PSDImage.open(root / row['name'])
    assert (a.size, a.version, a.depth, a.color_mode) == (b.size, b.version, b.depth, b.color_mode)
    assert len(b._record.image_data.get_data(b._record.header)) == b.channels
    before, after = list(a.descendants()), list(b.descendants())
    idx, key = row['layer'], row['index']
    assert len(after) == max(len(before), 1) + int(bool(row.get('added')))
    siblings = 0
    for n, (old, new) in enumerate(zip(before, after)):
        assert old.name == new.name and old.kind == new.kind and old.layer_id == new.layer_id
        if n != idx:
            assert [(c.compression, c.data) for c in old._channels] == [(c.compression, c.data) for c in new._channels]
            siblings += len(old._channels)
    layer = after[idx]
    target = arrays(layer, b)
    peak = {8: 255, 16: 65535, 32: 1}[b.depth]
    if idx < len(before):
        ref = before[idx]
        assert ref.bbox == layer.bbox
        source = arrays(ref, a)
        for c, channel in source.items():
            if c == key:
                continue
            if c < -1 or c >= len({'CMYK': 'CMYK','Lab': 'Lab','RGB': 'RGB'}.get(row['mode'], 'g')):
                assert target[c].data == channel.data
            else:
                np.testing.assert_array_equal(samples(target[c], layer, b), samples(channel, ref, a),
                                              err_msg=f'other component {c}')
            siblings += 1
        if -1 not in source and -1 in target:
            assert np.all(samples(target[-1], layer, b) == peak)
    values = samples(target[key], layer, b)
    alpha = samples(target.get(-1), layer, b)
    s = row['selection']
    x, y = s['x'] - layer.left, s['y'] - layer.top
    chosen = np.zeros_like(values, dtype=bool)
    chosen[y:y+s['height'], x:x+s['width']] = True
    if alpha is not None:
        chosen &= alpha > 0
    assert chosen.any()
    value = np.float32(97 / 255) if b.depth == 32 else peak * 97 // 255
    assert np.all(values[chosen] == value), 'edited values'
    if idx < len(before):
        orig = samples(source[key], ref, a)
        np.testing.assert_array_equal(values[~chosen], orig[~chosen], err_msg='outside selection')
    return {'ok': True, 'planes': siblings, 'pixels': int(chosen.sum()), 'original': idx < len(before),
            'high': b.depth > 8, 'device': row['mode'] in ('CMYK', 'Lab')}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = check(row, root)
        except Exception as e:
            result = {'error': str(e)[:400] or type(e).__name__}
        print(json.dumps({'file': row['file'], **result}, ensure_ascii=False))
