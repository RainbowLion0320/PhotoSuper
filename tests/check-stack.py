"""Verify editor-independent statistics, child data and two smart instances."""
from pathlib import Path
from io import BytesIO
import math
import numpy as np
from psd_tools import PSDImage

directory = Path('output/playwright')


def contents(layer):
    assert layer.kind == 'smartobject'
    return PSDImage.open(BytesIO(layer.smart_object.data))


def entropy(a):
    _, counts = np.unique(a, return_counts=True)
    return sum(-(c / a.size) * math.log2(c / a.size) for c in counts)


def sigma(a):
    for _ in range(3):
        if len(a) <= 2:
            break
        keep = np.abs(a - a.mean()) <= 2 * a.std(ddof=1)
        if not keep.any() or keep.all():
            break
        a = a[keep]
    return a.mean()


functions = {
    'mean': np.mean, 'median': np.median, 'percentile': np.median, 'entropy': entropy,
    'variance': lambda a: a.var(ddof=1), 'standardDeviation': lambda a: a.std(ddof=1),
    'kurtosis': lambda a: ((a-a.mean())**4).sum() / ((a.size-1) * a.std(ddof=1)**4),
    'skewness': lambda a: ((a-a.mean())**3).sum() / ((a.size-1) * a.std(ddof=1)**3),
    'summation': np.sum, 'minimum': np.min, 'maximum': np.max, 'range': np.ptp,
    'sigmaMean': sigma, 'rms': lambda a: np.sqrt(np.mean(a*a)),
    'mad': lambda a: np.median(np.abs(a - np.median(a))), 'count': len,
}


def verify(name, method, depth):
    doc = PSDImage.open(directory / 'stack' / f'{name}.psd')
    nested = contents(doc[0])
    assert len(nested) == 8 and doc.depth == nested.depth == depth
    assert 4991 in nested.image_resources
    assert all(not l.visible and l.name.startswith('Exposure ') for l in list(nested)[:-1])
    assert nested[-1].visible
    samples = np.array([l.numpy()[40, 16, :3] for l in list(nested)[:-1]], dtype=np.float64)
    expected = np.array([method(col) for col in samples.T])
    tol = {8: 1/255, 16: 2/65535, 32: 1e-5}[depth]
    for l in (nested[-1], doc[0]):
        image = l.numpy()
        np.testing.assert_allclose(image[40, 16, :3], expected, rtol=2e-6, atol=tol)
        assert np.all(image[:, 90:, 3] == 0)
        assert np.all(image[:20, 32:58, 3] == 1)
        if method in (np.mean, np.median, sigma):
            np.testing.assert_allclose(image[4, 40, :3], samples[1], rtol=0, atol=tol)


def instances():
    before, changed, off = (PSDImage.open(directory / f'stack-{key}.psd')
                            for key in ['browser', 'edited', 'off'])
    assert len(before) == len(changed) == len(off) == 2
    assert before[0].smart_object.unique_id != before[1].smart_object.unique_id
    assert before[0].smart_object.data == changed[0].smart_object.data == off[0].smart_object.data
    a, b = [contents(l) for l in before]
    c, d = contents(changed[1]), contents(off[1])
    assert len(a) == len(b) == len(d) == 3 and len(c) == 4
    assert 4991 not in d.image_resources
    assert all(l.visible for l in d)
    assert d[-1].name == c[-2].name == 'red sample'
    for i in range(2):
        assert a[i].topil().tobytes() == b[i].topil().tobytes() == c[i].topil().tobytes() == d[i].topil().tobytes()
    samples = np.array([l.numpy() for l in list(a)[:2]])
    np.testing.assert_allclose(before[0].numpy(), np.percentile(samples, 75, axis=0), atol=.5/255+1e-6)
    np.testing.assert_allclose(before[1].numpy(), np.max(samples, axis=0), atol=.5/255+1e-6)
    assert np.all(changed[1].numpy()[:16, :48, 0] == 1)
    assert off[1].topil().getpixel((8, 8))[:3] == (255, 0, 0)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    for label, method in functions.items():
        verify(label, method, 32)
    verify('mean-16', np.mean, 16)
    verify('median-8', np.median, 8)
    instances()
    print('16 statistical modes, two integer-depth results, independent instances, edit and disable verified')
