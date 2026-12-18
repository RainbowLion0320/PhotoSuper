"""Read preview-recovery.js copies, optional Photoshop returns and browser save."""
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
fit = '--fit' in sys.argv
assert len(cases) == len({row['file'] for row in cases}) == (10 if fit else 22)


def planes(doc):
    data = doc._record.image_data.get_data(doc._record.header)
    return np.stack([np.frombuffer(p, dtype=np.uint8) for p in data]).reshape(
        doc.channels, doc.height, doc.width
    ).astype(np.int16)


def channels(layer):
    return [(tag.id, c.compression, c.data) for tag, c in zip(layer._record.channel_info, layer._channels)]


def recovered(source, result, name, fitted=False):
    assert result[1].kind == 'type' and result[1].text == 'Format 9g', name
    if fitted:
        t, u = source[1].transform, result[1].transform
        assert (t == u) == ('type-cache' in name), name
        assert 0 < u[0] <= t[0] and np.allclose(np.array(t[:4]) * u[0], np.array(u[:4]) * t[0])
        assert 0 < u[5] < result.height
        layer = result[1]
        index = next(i for i, info in enumerate(layer._record.channel_info) if info.id == -1)
        mask = layer._channels[index].get_data(layer.width, layer.height, 8, result.version)
        y, x = np.nonzero(np.frombuffer(mask, dtype='u1').reshape(layer.height, layer.width))
        assert x.min() + layer.left >= 0 and x.max() + layer.left < result.width
        assert y.min() + layer.top >= 0 and y.max() + layer.top < result.height
    else:
        assert result[1].transform == source[1].transform, name
    assert source[1].bbox == (0, 0, 0, 0), name
    assert result[1].width > 0 and result[1].height > 0, name
    assert channels(source[0]) == channels(result[0])
    if 'baseline' in name and not fitted:
        assert result[1].transform[5] == 0 and result[1].top < 0
    else:
        assert np.count_nonzero(planes(result)[0] < 100) > 100, name


maximum = hosts = edits = 0
for case in cases:
    name = case['file']
    src = PSDImage.open(root / 'original' / name)
    d = PSDImage.open(root / 'input' / name)
    assert src.version == d.version == (2 if name.endswith('.psb') else 1)
    assert src.size == d.size and src.depth == d.depth == 8, name
    before, after = list(src.descendants()), list(d.descendants())
    assert [(l.name, l.kind, l.visible) for l in before] == [(l.name, l.kind, l.visible) for l in after]
    img = planes(d)
    if case['state'] == 'text':
        recovered(src, d, name, fit)
    else:
        assert [channels(l) for l in before] == [channels(l) for l in after], name
        assert img.shape[0] == 4 and img[3, 0, 0] == 0
        if case['state'] in ('paper', 'matte'):
            assert img[3, 26, 56] == 153 and img[3, 48, 120] == 255
            assert np.max(abs(img[:3, 26, 56] - [110, 149, 176])) <= 1, name
        elif 'vector-groups' in name:
            assert img[:, 50, 181].tolist() == [0, 255, 0, 255], name
            assert img[:, 30, 70].tolist() == [0, 255, 255, 255], name
        else:
            opacity = 255 if 'opaque' in name else 64 if 'pixel' in name else 128
            assert np.all(img[3, 16:56, 14:106] == opacity), name
            assert np.count_nonzero(img[3]) == 92 * 40, name
    if '--host' in sys.argv:
        target = root / 'returned' / (Path(name).stem + '.psd')
        host = PSDImage.open(target)
        assert [l.kind for l in host.descendants()] == [l.kind for l in after], name
        image = planes(host)
        assert img.shape == image.shape
        if d.channels == 4:
            assert np.array_equal(img[3], image[3]), name
            delta = abs(img[:3] - image[:3])[:, img[3] > 0]
        else:
            delta = abs(img - image)
        assert delta.max() <= 2, (name, delta.max())
        maximum = max(maximum, int(delta.max()))
        hosts += 1
        if case['state'] == 'text':
            edited = PSDImage.open(target.with_name('edited-' + target.name))
            assert edited[1].kind == 'type' and edited[1].text == 'Updated 3g'
            edits += 1
if '--browser' in sys.argv:
    recovered(PSDImage.open(root / 'original/type-cache.psd'), PSDImage.open(root / 'browser.psd'), 'browser')
    recovered(PSDImage.open(root / 'original/baseline-cache.psd'), PSDImage.open(root / 'fit.psd'), 'baseline', True)
if '--migration' in sys.argv:
    with zipfile.ZipFile(root / 'migration.zip') as bundle:
        report = json.loads(bundle.read('migration.json'))
        summary = report['summary']
        assert summary['failed'] == 0 and summary['rebuiltPreviews'] == summary['copies'] == 22
        assert summary['restoredText'] == 4 and summary['thumbnails'] == 22
        expected = {row['file']: row['state'] for row in cases}
        for row in report['files']:
            name = Path(row['source']).name
            info = row['previewRepair']
            state = expected.pop(name)
            assert info['state'] == state and info['readback']['max'] == 0
            raw = bundle.read(row['output'])
            assert hashlib.sha256(raw).hexdigest() == row['sha256']
            copy = PSDImage.open(io.BytesIO(raw))
            original = PSDImage.open(root / 'original' / name)
            assert (copy.size, copy.version, copy.depth) == (original.size, original.version, original.depth)
            if state == 'text':
                recovered(original, copy, name)
            else:
                assert [channels(l) for l in original.descendants()] == [channels(l) for l in copy.descendants()]
                assert np.array_equal(planes(copy), planes(PSDImage.open(root / 'input' / name))), name
        assert not expected
        print('ZIP validated, 22 hashes, 18 reference previews, 4 restored type layers')
print(len(cases), 'copies,', hosts, 'Photoshop returns, max channel delta', maximum, 'native edits', edits)
