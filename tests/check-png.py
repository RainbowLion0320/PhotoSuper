"""Check all static PNG color types with independent PNG and PSD decoders.
Run with PyPNG, NumPy and psd-tools. Optional --browser checks browser.png.js.
"""
import argparse
import logging
import subprocess
from tempfile import TemporaryDirectory
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
import png
import numpy as np
from pathlib import Path

def generate(root):
    root.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(2897)
    w, h = 137, 43
    for kind in ['gray', 'ga', 'rgb', 'rgba', 'palette']:
        for depth in ([1, 2, 4, 8, 16] if kind == 'gray' else [1, 2, 4, 8] if kind == 'palette' else [8, 16]):
            levels = 1 << depth
            ch = {'gray': 1, 'ga': 2, 'rgb': 3, 'rgba': 4, 'palette': 1}[kind]
            values = rng.integers(0, levels, (h, w * ch), dtype='uint16')
            opts = dict(bitdepth=depth, greyscale=kind in ('gray', 'ga'), alpha=kind in ('ga', 'rgba'))
            if kind == 'palette':
                opts = dict(palette=[(i, (i * 9) % 256, 245, (i * 33) % 256) for i in range(levels)], bitdepth=depth)
            if kind in ('gray', 'rgb'):
                opts.update(transparent=tuple(int(i) for i in values[0, :ch]) if ch == 3 else int(values[0, 0]))
            if kind in ('ga', 'rgba'):
                values[0, ch - 1::ch][:6] = [0, 1, 2, levels // 2, levels - 2, levels - 1]
            for interlace in (False, True):
                name=f'{kind}-{depth}-{int(interlace)}'
                with (root / (name + '.png')).open('wb') as stream:
                    png.Writer(w, h, interlace=interlace, **opts).write(stream, values.tolist())
                _, _, rows, info = png.Reader(filename=str(root / (name + '.png'))).asRGBA()
                reference = np.array([list(row) for row in rows], dtype='uint16')
                if info['bitdepth'] < 8:
                    reference *= 255 // ((1 << info['bitdepth'])-1)
                reference.astype('<u2' if depth == 16 else 'u1').tofile(root / (name + '.raw'))


def check(path, source, output):
    psd = PSDImage.open(source)
    layer = psd[0]
    depth = 16 if '-16-' in path.stem else 8
    assert depth == psd.depth and psd.size == (137, 43)
    ref = np.fromfile(path, '<u2' if depth == 16 else 'u1').reshape(43, 137, 4)
    assert psd.color_mode.value == (1 if path.stem.startswith(('gray-', 'ga-')) else 3)
    ids = [c.id for c in layer._record.channel_info]
    for channel in ([0, 1, 2] if psd.color_mode.value == 3 else [0]) + [-1]:
        if channel not in ids:
            assert channel == -1 and np.all(ref[:, :, 3] == (1 << depth) - 1)
            continue
        data = layer._channels[ids.index(channel)].get_data(137, 43, depth, psd.version)
        values = np.frombuffer(data, '>u2' if depth == 16 else 'u1').reshape(43, 137)
        np.testing.assert_array_equal(values, ref[:, :, channel])
    _, _, rows, info = png.Reader(filename=str(output)).asRGBA()
    assert info['bitdepth'] == depth
    result = np.array([list(v) for v in rows], dtype='uint16').reshape(ref.shape)
    np.testing.assert_array_equal(result, ref)
    return ref.size


if __name__ == '__main__':
    logging.getLogger('psd_tools').setLevel(logging.ERROR)
    TYPES.pop(1074, None)
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', action='store_true')
    parser.add_argument('--prepare', action='store_true')
    options = parser.parse_args()
    with TemporaryDirectory() as folder:
        root = Path(folder)
        generate(root)
        ui = Path('output/playwright')
        if options.prepare:
            ui.mkdir(parents=True, exist_ok=True)
            (ui / 'alpha-16.png').write_bytes((root / 'rgba-16-1.png').read_bytes())
        subprocess.run(['node', 'tests/png-fixture.js', str(root)], check=True)
        samples = sum(check(f, f.with_suffix('.psd'), f.with_suffix('.back')) for f in root.glob('*.raw'))
        assert samples == 706920
        print(f'30 PNG/PSD pairs verified independently, {samples} samples')
        if options.browser:
            check(root / 'rgba-16-1.raw', ui / 'alpha-back.psd', ui / 'alpha-roundtrip.png')
            print('Browser clipboard-independent PNG/PSD export verified')
