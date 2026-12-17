"""Check the localization of edits from browser.faces.js on two 512 px portraits."""
from pathlib import Path
import numpy as np
from psd_tools import PSDImage

folder = Path("output/playwright")
original = PSDImage.open(folder / "face-pair.psd")
before = np.asarray(original.topil())[:, :, :3]
assert before.shape == (512, 1024, 3)
for name, box in [('eye', (681, 68, 740, 128)), ('smile', (182, 116, 267, 175))]:
    doc = PSDImage.open(folder / ('face-' + name + '.psd'))
    after = np.asarray(doc.topil())[:, :, :3]
    descriptor = doc[0].tagged_blocks.get_data(b'SoLd').data
    fx, = descriptor[b'filterFX'][b'filterFXList']
    assert fx[b'Fltr'][b'LqMe'].value[4:12] == b'yfqLhseM'
    left, top, right, bottom = box
    y, x = np.where((after != before).any(2))
    assert x.min() >= left and x.max() < right
    assert y.min() >= top and y.max() < bottom
    assert len(x) >= 240
    print(name, len(x), 'changed pixels localized to', box)
