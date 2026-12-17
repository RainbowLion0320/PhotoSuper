"""Read browser.clipboard.js outputs independently with psd-tools."""
from pathlib import Path
from psd_tools import PSDImage

folder = Path('output/playwright')
inside = PSDImage.open(folder / 'clipboard-inside.psd')
assert len(inside) == 3
assert inside[1].bbox == (108, 100, 138, 148)
assert inside[2].bbox == (75, -29, 795, 431)
mask = inside[2].mask
assert mask and mask.bbox == (310, 112, 560, 290) and mask.background_color == 0
assert mask.topil().getextrema() == (255, 255)
doc = PSDImage.open(folder / 'clipboard-layer.psd')
assert len(doc) == 4 and doc[3].kind == 'type' and doc[3].text == 'Dolomiti'
assert abs(doc[3].left + doc[3].right - doc.width) <= 1
assert abs(doc[3].top + doc[3].bottom - doc.height) <= 1
new = PSDImage.open(folder / 'clipboard-new.psd')
assert new.size == (30, 48) and len(new) == 1
assert new.topil().getpixel((5, 5))[:3] == (225, 183, 59)
print('Clipboard dimensions, original and centered placement, rectangular mask and editable type verified.')
