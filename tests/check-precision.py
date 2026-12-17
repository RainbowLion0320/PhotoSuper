from psd_tools import PSDImage

p = PSDImage.open("output/playwright/ui-lab16.psb")
assert p._record.header.version == 2 and p.color_mode == 9 and p.depth == 16
assert p.channels == 4 and p.size == (160, 120)
assert len(p) == 2 and p[1].name == "矩形"
resolution = p.image_resources.get_data(1005).tobytes()
assert int.from_bytes(resolution[:4], 'big') == int.from_bytes(resolution[8:12], 'big') == 300 * 65536
assert len(p._record.image_data.get_data(p._record.header)) == 4
print("Lab, 16-bit PSB, 300 PPI, transparency and layer names OK")
