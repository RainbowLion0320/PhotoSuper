"""Compare independently decoded user mask samples, Alpha plane and path."""
from psd_tools import PSDImage

doc = PSDImage.open("output/playwright/selection.psd")
assert doc.channels == 5 and doc.depth == 8
assert doc.image_resources.get_data(1045)[-1].rstrip("\0") == "山峰"
layer = doc[0]
assert layer.has_mask() and layer.mask.background_color == 0
left, top, right, bottom = layer.mask.bbox
channel = doc._record.image_data.get_data(doc._record.header)[-1]
expected = bytearray(doc.width * doc.height)
data = layer.mask.topil().tobytes()
for row in range(bottom - top):
    start = (row + top) * doc.width + left
    expected[start:start+right-left] = data[row*(right-left):(row+1)*(right-left)]
assert bytes(expected) == channel
assert len(set(data)) > 128
sample = lambda x, y: channel[round(y * doc.height) * doc.width + round(x * doc.width)]
assert sample(.5, .5) == 0 and sample(.5, .28) == 255
assert sample(.30, .50) == 0 and sample(.33, .53) == 255
paths = doc.image_resources.get_data(1025)
assert len(paths) >= 3
print("Verified the entire Alpha channel, fractional user mask, inner hole, quick-mask stroke and work path")
