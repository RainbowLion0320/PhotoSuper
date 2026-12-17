"""Independent native layer reader for gradient-map round trips."""
import argparse
import json
import logging
from pathlib import Path

from psd_tools import PSDImage

logging.getLogger('psd_tools').setLevel(logging.ERROR)


def maps(file):
    doc = PSDImage.open(file)
    return [l.tagged_blocks.get_data(b'grdm') for l in doc.descendants() if b'grdm' in l.tagged_blocks]


def keep(a, b):
    assert a.version == b.version and a.method == b.method
    assert a.name == b.name and a.interpolation == b.interpolation
    assert a.is_dithered == b.is_dithered and a.is_reversed != b.is_reversed
    assert a.random_seed == b.random_seed
    for key in ['color_stops', 'transparency_stops']:
        src = getattr(a, key)
        dst = list(getattr(b, key))
        assert len(dst) == len(src) + 1
        for entry in src:
            found = next(row for row in dst if row.tobytes() == entry.tobytes())
            dst.remove(found)
        if key == 'color_stops':
            assert dst[0].location == 2007 and dst[0].midpoint == 41
            assert dst[0].color == (5140, 63735, 33153, 0)
        else:
            assert (dst[0].location, dst[0].midpoint, dst[0].opacity) == (1720, 37, 51)


def test(folder, web, corpus):
    a, = maps(folder / 'map-extra.psd')
    b, = maps(folder / 'map-extra-edit.psd')
    keep(a, b)
    assert b.color_stops[0].color[0] == 0x1812 and b.color_stops[-1].color[3] == 0x486c
    verified = 0
    for mode in ['RGB', 'Lab', 'CMYK', 'Grayscale']:
        for depth in ([8, 16, 32] if mode in ['RGB', 'Grayscale'] else [8, 16]):
            ext = 'psb' if depth == 16 else 'psd'
            g, noise = maps(folder / f'map-{mode}{depth}.{ext}')
            assert g.version == 3 and g.method == b'Perc' and g.interpolation == 3031
            assert g.is_reversed and g.is_dithered and len(g.color_stops) == 4
            assert g.color_stops[1].midpoint == 57 and g.color_stops[1].location == 1270
            assert g.transparency_stops[1].opacity == 153 and g.transparency_stops[1].midpoint == 36
            assert noise.mode == 1 and noise.color_model == 6 and noise.roughness == 2560
            assert noise.random_seed == 2**32 - 10031 and noise.show_transparency and noise.use_vector_color
            verified += 1
    if web:
        g, noise = maps(folder / 'map-web.psd')
        assert g.name.rstrip('\0') == 'Color sampler'
        assert g.method == b'Perc' and len(g.color_stops) == 8
        assert g.is_reversed and g.is_dithered
        assert any(s.color[:3] == (59881, 24930, 21332) and (s.midpoint, s.location) == (44, 1065) for s in g.color_stops)
        assert [(s.location, s.opacity) for s in g.transparency_stops] == [(0, 255), (1270, 133), (4096, 255)]
        assert noise.random_seed == 2**32 - 8519337 and noise.color_model == 6
        assert noise.mode == noise.show_transparency == 1 and noise.roughness == 2560
        verified += 1
    changed = 0
    if corpus:
        for example in json.loads((folder / 'map-corpus.json').read_text()):
            left = maps(Path(example['file']))
            right = maps(folder / example['target'])
            assert len(left) == example['count'] == len(right)
            for before, after in zip(left, right):
                keep(before, after)
                changed += 1
    print('Gradient-map checks passed for the private words,', verified, 'generated files and', changed, 'source adjustments.')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('folder', type=Path, nargs='?', default=Path('output/playwright'))
    p.add_argument('--web', action='store_true')
    p.add_argument('--corpus', action='store_true')
    args = p.parse_args()
    test(args.folder, args.web, args.corpus)
