"""Read native Satin descriptors and merged planes independently on each side."""
import json
from pathlib import Path
import sys

import numpy as np
from tone_check import measure, pair


def check(layer, spec):
    assert layer.name == 'Satin' and layer.kind == 'pixel', spec
    effect = layer.tagged_blocks.get_data(b'lfx2')[b'ChFX']
    assert effect[b'enab'].value and effect[b'Md  '].enum == b'Nrml', spec
    assert float(effect[b'Opct']) == 100, spec
    assert all(float(effect[b'Clr '][key]) == 0 for key in (b'Rd  ', b'Grn ', b'Bl  ')), spec
    assert float(effect[b'Dstn']) == max(1, spec['distance']), spec
    assert float(effect[b'blur']) == spec['size'], spec
    assert float(effect[b'lagl']) == spec['angle'], spec
    assert effect[b'AntA'].value == spec['aa'] and effect[b'Invr'].value == spec['invert'], spec
    ramp = effect[b'MpgS']
    assert str(ramp[b'Nm  '].value).rstrip('\0') == spec['name'], spec
    assert [[float(p[b'Hrzn']), float(p[b'Vrtc'])] for p in ramp[b'Crv ']] == spec['points'], spec
    if spec['name'] == 'cone':
        assert not ramp[b'Crv '][1][b'Cnty'].value, spec


def compare(root):
    rows = json.loads((root / 'input/cases.json').read_text(encoding='utf8'))
    assert len(rows) == len({s['file'] for s in rows}) == 100
    for depth, count in ((8, 60), (16, 20), (32, 20)):
        errors = []
        for spec in rows:
            if spec['depth'] != depth:
                continue
            a, b = pair(root, dict(spec, mode='RGB'), check)
            assert a.shape == b.shape == (3, 144 * 120)
            err = measure(a, b, depth)
            assert np.isfinite(err).all() and err.max() <= (1 if depth == 8 else 0.03), (spec, err.max())
            if depth == 8 and spec['name'] == 'line':
                assert err.max() == 0, spec
            errors.append(err)
        assert len(errors) == count
        values = np.stack(errors)
        print(depth, count, 'samples', values.size, 'different', np.count_nonzero(values),
              'peak', float(values.max()), 'mean', float(values.mean()))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    compare(Path(sys.argv[1]))
