from psd_tools import PSDImage

p = PSDImage.open("output/playwright/ui-channels.psd")
assert p.channels == 5 and p.depth == 8
assert [s.rstrip("\0") for s in p.image_resources.get_data(1045)] == ["专色·天空", "明度反选"]
spot, selection = p.image_resources.get_data(1077).alpha_channels
assert spot.mode == 2 and selection.mode == 1
assert spot.opacity == 68 and (spot.c1, spot.c2, spot.c3) == (0x2727, 0x5e5e, 0xb5b5)
_, _, _, a, b = p._record.image_data.get_data(p._record.header)
target = next(layer for layer in p.descendants() if layer.name == "栏目")
assert target.has_mask() and target.mask.topil().tobytes() == b
assert a[0] + b[0] == 255 and b[len(b)//2 + p.width//2] == 255
print("Channel names, spot ink, opacity, mask and painted selection OK")
