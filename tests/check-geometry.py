"""Check the browser's layered, rotated and translated output independently."""
from math import isclose
from psd_tools import PSDImage
from psd_tools.constants import Resource

doc = PSDImage.open("output/playwright/geometry.psd")
assert doc.size == (544, 832)
assert len(doc) == 5 and len(doc[1]) == 3
assert doc[0].bbox == (0, 64, 512, 832)
info = doc.image_resources.get_data(Resource.RESOLUTION_INFO)
assert info.horizontal == info.vertical == 300 * 65536
guides = doc.image_resources.get_data(Resource.GRID_AND_GUIDES_INFO).data
assert len(guides) == 2 and guides[0] == (208 * 32, 1)
assert guides[1][1] == 0 and abs(guides[1][0] / 32 - 272) < 2
titles = [layer for layer in doc.descendants() if layer.kind == "type"]
assert len(titles) == 5 and titles[-1].bbox[0] == 80
assert all(t.transform[:4] == (0, 0.5, -0.5, 0) for t in titles)
assert isclose(titles[-1].transform[4], 108)
assert all(t.text for t in titles)
print("Verified 5 live type matrices, group, layout bounds, resolution, two guides and canvas size")
