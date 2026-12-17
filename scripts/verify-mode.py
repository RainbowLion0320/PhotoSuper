"""Independently inspect transformed PSD/PSB planes, masks, descriptors and FEid with psd-tools."""
import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage
from psd_tools.compression import decompress

logging.disable(logging.CRITICAL)
MODES = dict(Bitmap=0, Grayscale=1, Indexed=2, RGB=3, CMYK=4, Multichannel=7, Duotone=8, Lab=9)
CHANNELS = {0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 0, 8: 1, 9: 3}
TYPE = {8: 'u1', 16: '>u2', 32: '>f4'}


def samples(raw, w, h, depth):
    if depth == 1:
        return 1 - np.unpackbits(np.frombuffer(raw, np.uint8).reshape(h, -1), axis=1)[:, :w]
    a = np.frombuffer(raw, TYPE[depth]).reshape(h, w)
    if depth == 32:
        assert np.isfinite(a).all(), 'invalid float'
    return a


def scalar(before, after, d, e):
    if d == e:
        assert before.tobytes() == after.tobytes(), 'coverage bits'
        return
    scale = {1: 1, 8: 255, 16: 65535, 32: 1}
    scaled = before.astype(np.float64) / scale[d]
    if e == 32:
        expected = scaled.astype(np.float32)
    else:
        expected = np.floor(np.clip(scaled, 0, 1) * scale[e] + 0.5)
    assert np.array_equal(after, expected), ('coverage mismatch', d, e, np.max(abs(after-expected)))


def cache_plane(channel, rect, depth):
    top, left, bottom, right = rect
    w, h = right-left, bottom-top
    return samples(decompress(channel.data, channel.compression, w, h, depth, 2), w, h, depth)


def filters(a, b, m):
    count = 0
    for key in (b'FEid', b'FXid', b'FELS'):
        old = a.tagged_blocks.get_data(key, []) if a.tagged_blocks else []
        new = b.tagged_blocks.get_data(key, []) if b.tagged_blocks else []
        assert len(old) == len(new)
        for src, dst in zip(old, new):
            assert src.uuid == dst.uuid and src.rectangle == dst.rectangle and b.depth == dst.depth
            for c in dst.channels[:m]:
                cache_plane(c, dst.rectangle, dst.depth)
            if src.channels[-1].data:
                scalar(cache_plane(src.channels[-1], src.rectangle, src.depth),
                       cache_plane(dst.channels[-1], dst.rectangle, dst.depth), src.depth, dst.depth)
            if src.extra and src.extra.is_written:
                assert src.extra.rectangle == dst.extra.rectangle
                scalar(cache_plane(src.extra, src.extra.rectangle, src.depth),
                       cache_plane(dst.extra, dst.extra.rectangle, dst.depth), src.depth, dst.depth)
            count += 1
    return count


def planes(layer, doc):
    rec = layer._record
    out = {}
    for info, c, (w, h) in zip(rec.channel_info, layer._channels, rec.channel_sizes):
        if info.length > 2:
            assert w and h, 'empty channel geometry'
            out[info.id] = samples(c.get_data(w, h, doc.depth, doc.version), w, h, doc.depth)
    return out


def verify(item, root):
    if item.get('error'):
        raise ValueError(item['error'])
    assert Path(item['name']).name == item['name']
    a = PSDImage.open(item['file'])
    b = PSDImage.open(root / item['name'])
    op = item['op']
    assert (a.size, a.version, op['depth'], MODES[op['mode']]) == (b.size, b.version, b.depth, b.color_mode)
    n, m = CHANNELS[a.color_mode], CHANNELS[b.color_mode]
    # A few synthetic sources omit the merged planes entirely. In that case
    # there is no reference composite, but still verify every saved plane and
    # independently compare all original layer records and scalar channels.
    try:
        original = a._record.image_data.get_data(a._record.header)
    except (ValueError, OSError) as exc:
        if not item.get('rebuilt') or item['extra'] or 'length mismatch' not in str(exc):
            raise
        original = []
    merged = b._record.image_data.get_data(b._record.header)
    assert len(merged) == b.channels
    for p in merged[:m]:
        samples(p, *b.size, b.depth)
    extras = item['extra']
    for i in range(1, extras+1):
        scalar(samples(original[-i], *a.size, a.depth), samples(merged[-i], *b.size, b.depth), a.depth, b.depth)
    if not item.get('rebuilt') and len(original)-n > extras and len(merged)-m > extras:
        scalar(samples(original[n], *a.size, a.depth), samples(merged[m], *b.size, b.depth), a.depth, b.depth)
    if op.get('flatten'):
        assert len(b) <= 1
        return {'ok': True, 'extra': extras}
    left = list(a.descendants())
    right = list(b.descendants())
    assert len(left) == len(right) or not left and len(right) == 1, ('count', len(left), len(right))
    masks = text = smart = vector = channels = values = 0
    for x, y in zip(left, right):
        assert (x.name, x.kind, x.layer_id, x.visible, x.opacity, x.blend_mode) == (
            y.name, y.kind, y.layer_id, y.visible, y.opacity, y.blend_mode), 'identity'
        assert set(x.tagged_blocks.keys()) == set(y.tagged_blocks.keys()), 'tag keys'
        if x.kind == 'type':
            assert x.text == y.text, 'text'
            text += 1
        if x.kind == 'smartobject':
            assert x.smart_object.unique_id == y.smart_object.unique_id, 'smart object'
            smart += 1
        if x.has_vector_mask():
            assert y.has_vector_mask(), 'lost path'
            vector += 1
        src, dst = planes(x, a), planes(y, b)
        channels += len(dst)
        if 0 in src:
            assert set(range(m)) <= set(dst), 'missing process plate'
        for c, old in src.items():
            if c < 0 or c >= n:
                new = dst[c if c < 0 else c + m - n]
                scalar(old, new, a.depth, b.depth)
                masks += int(c < -1)
                values += old.size
            elif a.color_mode == b.color_mode and a.depth != 32 and b.depth != 32:
                if a.color_mode == 9 and c > 0:
                    expected = np.floor(old.astype(float) * 2**(b.depth-a.depth)+0.5)
                    assert np.array_equal(dst[c], np.minimum(expected, 2**b.depth - 1)), 'Lab neutral'
                else:
                    scalar(old, dst[c], a.depth, b.depth)
                values += old.size
    return {'ok': True, 'layers': len(right), 'planes': channels, 'masks': masks, 'extra': extras,
            'text': text, 'smart': smart, 'vector': vector, 'filters': filters(a, b, m),
            'values': values, 'high': b.depth > 8, 'large': b.version == 2}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = verify(row, root)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': row['file'], **result}))
