"""Verify output from browser.styles.js without reading through PhotoSuper."""
from pathlib import Path
import io
import struct

from psd_tools import PSDImage
from psd_tools.psd.patterns import Patterns
from psd_tools.psd.descriptor import DescriptorBlock

folder = Path('output/playwright')
data = (folder / 'custom-style.asl').read_bytes()
version, key, sub, length = struct.unpack_from('>H4sHI', data)
assert (version, key, sub) == (2, b'8BSL', 3)
patterns = Patterns.frombytes(data[12:12 + length])
assert len(patterns) == 1
assert struct.unpack_from('>I', data, 12 + length)[0] == 1
f = io.BytesIO(data[20 + length:])
identity = DescriptorBlock.read(f)
assert identity[b'Nm  '].value.rstrip('\x00') == '字效·光线'
preset = DescriptorBlock.read(f)[b'Lefx']
for name, scale in [('edited', 1), ('imported', 1.5)]:
    d = PSDImage.open(folder / ('styles-' + name + '.psd'))
    layer = next(l for l in d.descendants() if b'lmfx' in l.tagged_blocks)
    if name == 'edited':
        assert d.image_resources.get_data(1037) == 47
        assert layer.layer_id == 7 and layer.kind == 'type'
    effects = layer.tagged_blocks.get_data(b'lmfx')
    shadow, second = effects[b'dropShadowMulti']
    assert shadow[b'uglg'] and not second[b'uglg']
    assert [shadow[b'blur'].value, second[b'blur'].value] == [17 * scale, 8 * scale]
    assert shadow[b'TrnS'][b'Crv '][2][b'Vrtc'].value == 38
    stroke = effects[b'FrFX']
    assert stroke[b'Type'].enum == b'shapeburst'
    assert stroke[b'Grad'][b'Nm  '].value.rstrip('\x00') == '光线'
    assert stroke[b'Sz  '].value == 6 * scale
    bevel = effects[b'ebbl']
    assert not bevel[b'enab'] and bevel[b'useTexture'] and bevel[b'InvT']
    assert bevel[b'hglO'].value == 36 and bevel[b'textureDepth'].value == -43
    assert bevel[b'Ptrn'][b'Idnt'].value.rstrip('\x00') == patterns[0].pattern_id
    embedded = next(p for p in d.tagged_blocks.get_data(b'Patt') if p.pattern_id == patterns[0].pattern_id)
    assert embedded.tobytes() == patterns[0].tobytes()
    if scale == 1:
        for key in preset:
            assert preset[key].tobytes() == effects[key].tobytes()
print('Checked ASL, pattern, two ordered shadows, editable text, contour, stroke, bevel texture and 150% scale.')
