"""Independently verify the device samples, their raw storage and merged planes.
Run node tests/ink-fixture.js, optionally tests/browser.inks.js and --browser.
"""
import sys
import struct
from pathlib import Path
import numpy as np
from psd_tools import PSDImage

folder = Path("output/playwright")


def read(p):
    w, h = p.size
    dtype = 'u1' if p.depth == 8 else '>u2'
    layer = p[0]
    assert layer.size == (w, h)
    def decode(plane):
        return np.frombuffer(plane, dtype=dtype).reshape(h, w)
    colors = {info.id: decode(c.get_data(w, h, p.depth, p.version))
              for info, c in zip(layer._record.channel_info, layer._channels)}
    merged = [decode(v) for v in p._record.image_data.get_data(p._record.header)]
    return colors, merged


def same_bytes(a, b, skip):
    first = {info.id: (c.compression, c.data) for info, c in zip(a[0]._record.channel_info, a[0]._channels)}
    second = {info.id: (c.compression, c.data) for info, c in zip(b[0]._record.channel_info, b[0]._channels)}
    assert first.keys() == second.keys()
    for k in first:
        assert (first[k] == second[k]) == (k != skip), (k, skip)


for mode in ['CMYK', 'Lab']:
    for depth, ext in [(8, 'psd'), (16, 'psb')]:
        def load(suffix=''):
            return PSDImage.open(folder / f'ink-{mode}-{depth}{suffix}.{ext}')
        before, updated, turned = load(), load('-edit'), load('-rotated')
        top = 2**depth - 1
        n = 4 if mode == 'CMYK' else 3
        for alpha in (False, True):
            label = '-flat-alpha' if alpha else '-flat'
            flat = load(label)
            assert not len(flat)
            merged = [np.frombuffer(p, dtype='u1' if depth == 8 else '>u2').astype(float)
                      for p in flat._record.image_data.get_data(flat._record.header)]
            layer, _ = read(load(label+'-adjusted'))
            paint, _ = read(load(label+'-painted'))
            if alpha:
                np.testing.assert_array_equal(layer[-1].ravel(), merged[n])
            untouched = np.arange(63*47) != 13*63+15
            for i in range(n):
                plane = merged[i]
                if alpha:
                    scale = np.where(merged[n] > 0, merged[n], top)
                    white = (top+1)//2 if mode == 'Lab' and i else top
                    plane = np.floor(white+(plane-white)*top/scale+.5).clip(0, top)
                np.testing.assert_array_equal(layer[i].ravel(), plane)
                np.testing.assert_array_equal(paint[i].ravel()[untouched], plane[untouched])
            assert any(paint[i][13,15] != layer[i][13,15] for i in range(n))
        index = 3 if mode == 'CMYK' else 1
        assert before.depth == updated.depth == turned.depth == depth
        assert before.size == updated.size == (288, 168)
        assert turned.size == (168, 288)
        assert updated.channels == turned.channels == n + 2
        same_bytes(before, updated, index)
        a, am = read(before)
        b, bm = read(updated)
        c, cm = read(turned)
        y, x = np.indices((168, 288))
        for i in range(n):
            values = ((x * 13 + y * 3 + i * 173) % 607) / 606
            if i == 2:
                values = np.where(x % 72 < 36, .4, .95)
            elif i == 3:
                values = np.where(y % 42 < 21, .72, 1)
            expected = np.floor(top * values + .5).astype('int64')
            np.testing.assert_array_equal(am[i], expected)
            np.testing.assert_array_equal(a[i], expected)
            if index == i:
                expected[18:128, 8:128] = top - expected[18:128, 8:128]
                expected[36:108, 24:72] = top * 87 // 255
            np.testing.assert_array_equal(b[i], expected)
            np.testing.assert_array_equal(bm[i], expected)
            np.testing.assert_array_equal(c[i], np.rot90(expected, -1))
            np.testing.assert_array_equal(cm[i], c[i])
        for p, layers, merged in [(updated, b, bm), (turned, c, cm)]:
            np.testing.assert_array_equal(merged[n], layers[index])
            assert np.all(merged[n + 1] == 188 * (top // 255))
            assert [s.rstrip('\0') for s in p.image_resources.get_data(1045)] == ['分量快照', '独立专色']
            assert p.image_resources.get_data(1077).alpha_channels[-1].mode == 2
        if mode == 'CMYK':
            p = load('-curves')
            assert p[1].kind == 'levels' and p[1].data[4].gamma == 135
            assert p[2].kind == 'curves' and p[2].data.count_map == 19
            assert p[2].data.data[-1][1] == (121, 86)
            same_bytes(turned, p, None)
            color, mono = load('-mixer'), load('-mono')
            data = color[1]._data
            assert not data.monochrome and data.data == [0, 0, 0, 100, 0]
            rows = struct.unpack('>15h', data.unknown)
            assert rows == (0, 100, 0, 0, 0, 0, 0, 100, 0, 0, 100, 0, 0, 0, 0)
            same_bytes(turned, color, None)
            same_bytes(turned, mono, None)
            _, swapped = read(color)
            _, black = read(mono)
            # mixr applies coefficients on Photoshop working levels, then
            # rounds in ink polarity before encoding the file word.
            scale = 32768 if depth == 16 else 255
            working = [np.floor(v.astype(float)*scale/top+.5) for v in cm[:4]]
            def encoded(v):
                return np.floor(np.clip(v, 0, scale)*top/scale+.5)
            for i, j in enumerate([3, 1, 2, 0]):
                np.testing.assert_array_equal(swapped[i], encoded(working[j]))
            assert mono[1].monochrome and mono[1].data == [25, 0, 0, 75, -5]
            for x in black[:3]:
                assert np.all(x == top)
            ink = .25*(scale-working[0]) + .75*(scale-working[3]) - (51/1024)*scale
            np.testing.assert_array_equal(black[3], encoded(scale-np.floor(ink+.5)))
        else:
            p = load('-curves')
            assert p[1].kind == 'levels' and p[1].data[1].output_ceiling == 204
            assert p[2].kind == 'curves' and p[2].data.count_map == 9
            assert p[2].data.data[-1][-1] == (0, 255)
            same_bytes(turned, p, None)
            _, channels = read(p)
            np.testing.assert_allclose(channels[0], cm[0] * .8, atol=3)
            np.testing.assert_array_equal(channels[1], cm[1])
            np.testing.assert_allclose(channels[2], top - cm[2], atol=2)
            _, threshold = read(load('-threshold'))
            scale = 32768 if depth == 16 else 255
            white = np.rint(channels[0].astype(float) * scale / top) >= round(114*scale/255)
            np.testing.assert_array_equal(threshold[0], top * white)
            assert np.all(threshold[1] == (top + 1) // 2)
            assert np.all(threshold[2] == (top + 1) // 2)
        print(mode, depth, 'layers, plates, composite, rotation, extra alpha, spot and untouched bytes verified')

if '--browser' in sys.argv:
    src, paint, adjusted = [PSDImage.open(folder / (f + '.psb'))
                            for f in ('ink-CMYK-16', 'ui-ink-black', 'ui-ink-adjusted')]
    same_bytes(src, paint, 3)
    same_bytes(paint, adjusted, None)
    first, _ = read(src)
    result, merged = read(paint)
    assert paint.channels == 6
    np.testing.assert_array_equal(merged[4], 65535 - first[3])
    np.testing.assert_array_equal(merged[5], result[3])
    changes = np.count_nonzero(merged[4] != merged[5])
    assert 30 < changes < paint.width * paint.height // 2
    assert adjusted[1].data[4].gamma == 135
    assert adjusted[2].data.count_map == 17 and len(adjusted[2].data.data[1]) == 3
    print('Browser stroke on K, independent C/M/Y/alpha, K levels and K curve verified.', changes, 'pixels')
    initial = PSDImage.open(folder / 'ink-Lab-16.psb')
    adjusted = PSDImage.open(folder / 'ui-ink-lab.psb')
    same_bytes(initial, adjusted, None)
    assert adjusted[1].data[1].output_ceiling == 204
    assert adjusted[2].data.count_map == 9
    _, original = read(initial)
    _, affected = read(adjusted)
    np.testing.assert_array_equal(original[1], affected[1])
    np.testing.assert_allclose(original[0] * .8, affected[0], atol=3)
    assert np.count_nonzero(original[2] != affected[2]) > 0
    print('Browser Lab levels on L and curve on b verified. The a plate did not change.')
