"""Check browser.scale.js with an independent PSD parser."""
from pathlib import Path
import numpy as np
from psd_tools import PSDImage

folder = Path("output/playwright")
doc = PSDImage.open(folder / 'scale-small.psd')
assert doc.size == (410, 460) and len(doc) == 1
image = np.asarray(doc.topil())[:, :, :3]
for rgb, width, height in [((225, 183, 59), 49, 100), ((12, 54, 92), 51, 100), ((235, 39, 68), 20, 16)]:
    y, x = np.where((image == rgb).all(2))
    assert len(x) == width * height and np.ptp(x) + 1 == width and np.ptp(y) + 1 == height
assert not (image == (255, 17, 0)).all(2).any()
doc = PSDImage.open(folder / 'scale-selection.psd')
assert doc.size == (720, 460) and len(doc) == 2
assert doc[1].bbox == (95, 47, 204, 218)
old = PSDImage.open(folder / 'repair-source.psd')
for a, b in zip(doc[0]._channels, old[0]._channels):
    assert (a.compression, a.data) == (b.compression, b.data)
print("Protected areas retained 10,320 original pixels, removed target disappeared, original channels unchanged.")
