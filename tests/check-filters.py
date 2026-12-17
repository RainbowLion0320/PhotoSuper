"""Read the exact smart filter descriptors created by browser.filters.js."""
from io import BytesIO
from zlib import decompress
from psd_tools import PSDImage

parent = PSDImage.open('output/playwright/filters.psd')
layer = parent[0]
assert layer.kind == 'smartobject'
original = PSDImage.open(BytesIO(layer.smart_object.data))
assert original.size == parent.size and original._record.header.version == 2
raw = layer.tagged_blocks.get_data(b'SoLd').data[b'filterFX']
assert raw[b'enab'] and raw[b'filterMaskLinked']
effects = parent.tagged_blocks.get_data(b'FEid')
instance = layer.tagged_blocks.get_data(b'SoLd').data[b'placed'].value.rstrip('\0')
assert len(effects) == 1 and effects[0].uuid == instance
fx = effects[0]
assert tuple(fx.extra.rectangle) == (0,0,parent.height,parent.width)
assert fx.extra.compression == 2 and fx.channels[25].compression == 2
mask = decompress(fx.extra.data)
assert len(mask) == parent.width*parent.height
assert mask[0] == 255 and mask[(parent.height//2)*parent.width+parent.width//2] == 0
assert set(decompress(fx.channels[25].data)) == {255}
camera, blur, usm = raw[b'filterFXList']
assert camera[b'enab'] and blur[b'enab'] and not usm[b'enab']
assert camera[b'filterID'] == 2783
settings = camera[b'Fltr']
for key, value in [(b'Temp',32), (b'Tint',-20), (b'Ex12',-.5), (b'Cr12',22), (b'Sh12',45)]:
    assert settings[key] == value
assert blur[b'Fltr'].classID == b'GsnB' and blur[b'Fltr'][b'Rds '] == 4.8
assert usm[b'Fltr'].classID == b'UnsM'
assert usm[b'Fltr'][b'Rds '] == 2.25 and usm[b'Fltr'][b'Amnt'] == 160
assert usm[b'blendOptions'][b'Opct'] == 72
assert usm[b'blendOptions'][b'Md  '].enum == b'Lmns'
print('psd-tools verified original PSB, filter order, settings, visibility and blending')
