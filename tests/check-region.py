"""Compare the actual modified samples, Photoshop returns and untouched native records."""
from pathlib import Path
import json
import logging
import sys

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
logging.disable(logging.WARNING)
TYPES.pop(1074, None)
root = Path(sys.argv[1])
dtypes = {8: 'u1', 16: '>u2', 32: '>f4'}


def pixels(b, doc, h, w):
    return np.frombuffer(b, dtypes[doc.depth]).reshape(h, w)


def composite(doc):
    merged = doc._record.image_data.get_data(doc._record.header)
    return np.stack([pixels(x, doc, doc.height, doc.width) for x in merged], axis=2)


def planes(tile):
    doc = tile._psd
    result = {}
    for rec, ch in zip(tile._record.channel_info, tile._channels):
        x, y, r, b = tile.mask.bbox if rec.id == -2 else tile.bbox
        data = ch.get_data(r - x, b - y, doc.depth, doc.version)
        result[int(rec.id)] = (x, y, pixels(data, doc, b - y, r - x))
    return result


def layer(doc, name):
    return next(l for l in doc.descendants() if l.name == name)


def check(f):
    kind, name = f.name.split('-', 1)
    source = PSDImage.open(root / 'source' / name)
    edited = PSDImage.open(f)
    host = PSDImage.open(root / 'regions-return' / (f.stem + '.psd'))
    assert edited._record.header == source._record.header
    for other in [edited, host]:
        assert [(l.name, l.kind) for l in source.descendants()] == [(l.name, l.kind) for l in other.descendants()]
        assert source.depth == other.depth and source.color_mode == other.color_mode
        assert layer(source, 'Seal').smart_object.data == layer(other, 'Seal').smart_object.data
        assert layer(other, 'Cut').clipping and layer(other, 'Tile').has_mask()
    for a, b in zip(source.descendants(), edited.descendants()):
        if a.name == 'Tile':
            continue
        assert a._record.tobytes(version=source.version) == b._record.tobytes(version=edited.version), a.name
        assert [ch.tobytes() for ch in a._channels] == [ch.tobytes() for ch in b._channels]
    mask = np.zeros((edited.height, edited.width), dtype=bool)
    mask[76:91, 349:366] = True
    base, output, back = [composite(d) for d in (source, edited, host)]
    assert np.array_equal(np.any(base != output, axis=2), mask), f.name
    assert np.array_equal(output[mask], back[mask]), (f.name, np.abs(output[mask].astype(float)-back[mask]).max())
    origin, new, reopened = [planes(layer(d, 'Tile')) for d in (source, edited, host)]
    assert origin.keys() == new.keys() == reopened.keys()
    changes = []
    for i, (x, y, a) in origin.items():
        xx, yy, b = new[i]
        assert x == xx and y == yy
        if np.array_equal(a, b):
            continue
        changes.append(i)
        h, w = a.shape
        assert np.array_equal(a != b, mask[y:y+h, x:x+w]), (f.name, i)
        tx, ty, v = reopened[i]
        assert np.array_equal(v[76-ty:91-ty, 349-tx:366-tx], b[76-y:91-y, 349-x:366-x]), (f.name, i)
    # Both the orange swatch and the new mint swatch have 0% black.
    expected = [-2] if kind == 'mask' else [0] if kind == 'channel' else list(range(min(3, source.channels)))
    if kind == 'paint' and source.channels == 4:
        x, y, black = new[3]
        assert np.all(black[76-y:91-y, 349-x:366-x] == 2**edited.depth - 1)
    assert changes == expected, (f.name, changes)
    return dict(document=f.name, channels=changes, pixels=int(mask.sum()), hostDifference=0)


if not __debug__:
    raise RuntimeError('Enable assertions')
results = [check(f) for f in sorted((root / 'regions').glob('*.ps[bd]'))]
assert len(results) == 27
print(len(results), 'regional edits and returns,', sum(r['pixels'] for r in results),
      'verified pixels. Original records and untouched compressed planes preserved.')
if len(sys.argv) > 2:
    Path(sys.argv[2]).write_text(json.dumps(results, indent=2), encoding='utf-8')
