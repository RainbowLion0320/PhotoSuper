"""Independent readback after tests/browser.repair.js."""
from pathlib import Path
from psd_tools import PSDImage

folder = Path('output/playwright')
p = PSDImage.open(folder / 'repair.psd')
original = PSDImage.open(folder / 'repair-source.psd')
assert p.size == original.size == (720, 460)
assert [l.name for l in p] == ['背景', '内容识别填充', '修补', '内容感知移动', '内容感知扩展']
assert all(layer.kind == 'pixel' for layer in p)
assert [(c.compression, c.data) for c in p[0]._channels] == [(c.compression, c.data) for c in original[0]._channels]
merged = p.topil().convert('RGB')
for x, y in [(472, 312), (348, 122), (120, 115), (185, 115), (391, 154), (495, 154), (413, 155), (138, 319)]:
    r, g, b = merged.getpixel((x, y))
    assert abs(r-53-x/8) <= 2 and abs(g-135) <= 1 and abs(b-69-x/10) <= 2
for x, y, expected in [(414, 191, (225, 183, 59)), (479, 191, (12, 54, 92)),
                       (165, 304, (225, 183, 59)), (230, 304, (12, 54, 92))]:
    assert max(abs(a-b) for a, b in zip(merged.getpixel((x, y)), expected)) <= 6
for layer, point in zip(list(p)[1:], [(472, 312), (348, 122), (414, 191), (165, 304)]):
    alpha = layer.topil().convert('RGBA').getchannel('A')
    assert alpha.getpixel((point[0]-layer.left, point[1]-layer.top)) == 255
    assert alpha.getpixel((0, 0)) == 0
print("Independent fill, patch, move and extend layers, background gradients and input channel bytes verified.")
