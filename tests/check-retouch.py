"""Check original layer bytes, source transforms and repairs from browser.retouch.js."""
from pathlib import Path
from psd_tools import PSDImage

folder = Path('output/playwright')
p = PSDImage.open(folder / 'retouched.psd')
original = PSDImage.open(folder / 'repair-source.psd')
assert p.size == original.size == (720, 460)
assert len(p) == 2 and p[1].kind == 'pixel' and '修图' in p[1].name
assert p[0].topil().tobytes() == original[0].topil().tobytes()
assert [(a.compression, a.data) for a in p[0]._channels] == [(a.compression, a.data) for a in original[0]._channels]
merged = p.topil().convert('RGB')
edit = p[1].topil().convert('RGBA')
def check(point, rgb):
    assert merged.getpixel(point) == rgb
    assert edit.getpixel(point) == rgb + (255,)
check((561, 117), (225, 183, 59))
check((580, 117), (12, 54, 92))
check((283, 277), (12, 54, 92))
check((307, 277), (225, 183, 59))
# The second stroke is aligned, continuing from the green ramp below the square.
assert merged.getpixel((560, 179))[1] == 135
for x, y in [(472, 312), (348, 122)]:
    r, g, b = merged.getpixel((x, y))
    assert abs(r - 53 - x/8) <= 2 and abs(g-135) <= 1 and abs(b-69-x/10) <= 2
    assert edit.getpixel((x, y))[3] == 255
assert edit.getpixel((120, 131))[3] == 0
print("Aligned and reflected sources, two defects and original compressed channel bytes verified.")
