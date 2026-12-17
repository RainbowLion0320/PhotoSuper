"""Generate with node tests/hdr-fixture.js, then check outside the JS codec."""
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Tag


def linear(rgb):
    return (np.asarray(rgb) / 255) ** 2.2


def channels(descriptor):
    return [descriptor[k].value for k in (b'Rd  ', b'Grn ', b'Bl  ')]


for suffix in ('psd', 'psb'):
    p = PSDImage.open(Path('output/playwright') / ('hdr.' + suffix))
    assert p.depth == 32 and p.version == (2 if suffix == 'psb' else 1)
    assert [l.kind for l in p] == ['pixel', 'pixel', 'shape', 'gradientfill', 'exposure']
    original = np.asarray([-0.0625, 0.25, 2.0])
    assert (p[0].numpy('color') == original).all()
    shape = p[2]._record.tagged_blocks.get_data(Tag.VECTOR_STROKE_CONTENT_DATA)
    assert p[2].has_vector_mask()
    solid = linear([64, 128, 192])
    np.testing.assert_allclose(channels(shape[b'Clr ']), solid * 255)
    g = p[3]._record.tagged_blocks.get_data(Tag.GRADIENT_FILL_SETTING)
    stops = g[b'Grad'][b'Clrs']
    endpoints = (linear([32, 160, 64]), linear([224, 192, 255]))
    assert len(stops) == 2
    for stop, expected in zip(stops, endpoints):
        np.testing.assert_allclose(channels(stop[b'Clr ']), expected * 255)
    assert p[3].mask.bbox == (64, 0, 96, 64)
    assert np.all(p[3].numpy('mask') == 1)
    expected = np.empty((64, 128, 3))
    expected[:, :32] = (original * 127 + 128) / 255
    expected[:, 32:64] = solid
    expected[:, 64:96] = np.linspace(*endpoints, 32, endpoint=False)
    expected[:, 96:] = original
    np.testing.assert_allclose(p.numpy('color'), 2 * expected, atol=0.000002)
    print(suffix, "32-bit signed layers, vector fill, ramp, mask and all 8192 merged pixels verified.")
