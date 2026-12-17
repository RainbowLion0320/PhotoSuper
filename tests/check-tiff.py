"""Check the browser output or optional synthetic input / output pair with independent readers."""
from pathlib import Path
import json
import sys

import numpy as np
import psdtags as tags
from psd_tools import PSDImage
import tifffile


def samples(page):
    a = page.asarray()
    if page.planarconfig == 2 and a.ndim == 3:
        a = np.moveaxis(a, 0, 2)
    if page.photometric == 0 and a.dtype == 'bool':
        a = ~a
    return a


def layers(page):
    return tags.TiffImageSourceData.frombytes(page.tags[37724].value).layers


def name(layer):
    return next((t.value for t in layer.info if t.key == tags.PsdKey.UNICODE_LAYER_NAME), layer.name)


def browser(root):
    original = root / 'exchange.tif'
    assert original.read_bytes() == (root / 'tiff-original.tif').read_bytes()
    with tifffile.TiffFile(original) as f:
        assert f.byteorder == '<' and len(f.pages) == 1
        page = f.pages[0]
        assert page.planarconfig == 2 and page.is_tiled and page.compression == 5
        records = layers(page)
        assert len(records) == 9
        assert sum(t.key == tags.PsdKey.TYPE_TOOL_OBJECT_SETTING for l in records for t in l.info) == 5
        names = list(map(name, records))
        assert names[-1] == 'Dolomiti'
        proof = samples(page)
    with tifffile.TiffFile(root / 'tiff-pages.tif') as f:
        assert len(f.pages) == 2
        for i, page in enumerate(f.pages):
            assert page.tags[297].value == (i, 2)
            assert list(map(name, layers(page))) == names[:-1] + (['TIFF 验证'] if not i else ['Dolomiti'])
            assert np.array_equal(samples(page), proof)
    psd = PSDImage.open(root / 'tiff-edit.psd')
    assert len(list(psd._record._iter_layers())) == 9
    assert len([l for l in psd.descendants() if l.kind == 'type']) == 5
    assert psd[-1].name == 'TIFF 验证'
    assert np.array_equal(np.asarray(psd.topil()), proof)
    print('Verified TIFF copy, page order, 9 layer records, 5 text layers and identical PSD/TIFF composites')


def fixtures(src, dst):
    data = json.loads((src / 'fixtures.json').read_text())
    planes = 0
    for row in data:
        path = row['name']
        assert Path(path).name == path
        with tifffile.TiffFile(src / path) as a, tifffile.TiffFile(dst / path) as b:
            assert a.byteorder != b.byteorder
            first, last = a.pages[0], b.pages[0]
            old, new = samples(first), samples(last)
            k = first.tags.valueof(274, 1)
            old = (old, old[:, ::-1], old[::-1, ::-1], old[::-1], old.T,
                   old[::-1].T, old[::-1, ::-1].T, old[:, ::-1].T)[k-1]
            assert np.array_equal(old, new), path
            assert last.tags[274].value == 1
            if path == 'palette.tif':
                assert np.array_equal(first.colormap, last.colormap)
            if 37724 in first.tags:
                before, after = layers(first), layers(last)
                assert len(after) == 2 and name(after[1]) == '照片 é'
                for one, two in zip(before, after, strict=True):
                    assert one.rectangle == two.rectangle and one.opacity == two.opacity
                    for x, y in zip(one.channels, two.channels, strict=True):
                        assert x.channelid == y.channelid and np.array_equal(x.data, y.data), path
                        planes += 1
    with tifffile.TiffFile(dst / 'pages.tif') as f:
        assert len(f.pages) == 6
        for i, page in enumerate(f.pages):
            assert page.tags[297].value == (i, 6)
            assert name(layers(page)[1]) == '照片 é'
    print('Verified', len(data), 'sample arrays,', planes, 'layer planes and six pages')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable Python assertions')
    if len(sys.argv) == 3:
        fixtures(*map(Path, sys.argv[1:]))
    else:
        browser(Path('output/playwright'))
