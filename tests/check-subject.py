"""Read offline subject selections through an independent PSD implementation."""

from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage

for file in sys.argv[1:] or ["output/playwright/people.psd"]:
    doc = PSDImage.open(file)
    assert doc.size == (1024, 512) and doc.depth == 8
    expected = ["两个人物", "右侧点选", "左侧人物"]
    names = [n.rstrip("\0") for n in doc.image_resources.get_data(1045)]
    assert names[-3:] == expected, names
    planes = doc._record.image_data.get_data(doc._record.header)
    pair, clicked, single = [np.frombuffer(b, np.uint8).reshape(512, 1024) for b in planes[-3:]]
    layer = doc[0]
    mask = layer.mask
    assert mask is not None and mask.background_color == 0
    x, y, right, bottom = mask.bbox
    samples = np.zeros_like(single)
    samples[y:bottom, x:right] = np.asarray(mask.topil())
    np.testing.assert_array_equal(single, samples)
    assert not single[:, 512:].any()
    assert not clicked[:, :512].any()
    assert clicked[100:140, 712:757].min()>245
    assert clicked[295:447,640:734].mean()>240
    for matte in (single[:, :512], pair[:, :512], pair[:, 512:]):
        assert matte[100:140, 200:245].min() > 245
        assert matte[10:100, 375:465].max() < 20
        assert matte[295:447, 128:222].min() > 248  # opaque torso
        assert matte[332:443, 64:129].mean() > 241  # sleeve
        assert matte[173:213, 30:59].max() < 8  # flags behind both people
        assert matte[400:470, 358:484].mean() > 242  # helmet
        assert np.count_nonzero((matte > 0) & (matte < 255)) > 300
        assert 0.23 < matte.mean() / 255 < 0.71
    print(Path(file).name, "3 Alpha channels and", samples.size, "exact mask samples")
