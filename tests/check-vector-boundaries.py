"""Verify unflattened curves and every planar sample against a Photoshop redraw."""
import hashlib
import json
from pathlib import Path
import sys

from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
assert len(cases) == len({c['file'] for c in cases}) == 20
expected = {
    8: '3ae3de262ca3c01ffad1fa5d214f9383abcc4be4fb5bc7c5e3e40ec9143d5ce0',
    32: 'b9ca6a6a1ed14bc1a82083c254c231c34cea5b5ba7167389653bdac145c4ad02',
}


def read(path, depth, name):
    doc = PSDImage.open(path)
    size = (128, 2048) if name.endswith('-x.psd') else (2048, 128)
    assert doc.size == size and doc.depth == depth and doc.channels == 4, path
    assert len(doc) == 17, path
    paths = []
    for i, layer in enumerate(doc[1:]):
        assert layer.name == 'Shape ' + str(i) and layer.visible, path
        assert layer.kind == 'shape' and layer.has_vector_mask(), path
        assert len(layer.vector_mask.paths) == 1, path
        curve = layer.vector_mask.paths[0]
        assert len(curve) == (3 if name.startswith('arc-') else 4), path
        paths.append([(p.preceding, p.anchor, p.leaving) for p in curve])
    planes = b''.join(doc._record.image_data.get_data(doc._record.header))
    assert len(planes) == 4 * 128 * 2048 * (depth // 8)
    return paths, planes


for depth, sha in expected.items():
    digest = hashlib.sha256()
    for case in cases:
        if case['depth'] != depth:
            continue
        name = case['file']
        output = read(root / 'input' / name, depth, name)
        reference = read(root / 'returned' / name, depth, name)
        assert output[0] == reference[0], name + ' changed vector control points'
        assert output[1] == reference[1], name + ' changed composite'
        digest.update(name.encode('ascii'))
        digest.update(reference[1])
    assert digest.hexdigest() == sha
    print(f'{depth}-bit, 160 editable shapes, 10485760 identical channel values')
