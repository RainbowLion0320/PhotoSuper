"""Independent checks on the files created in browser.area.js."""
from pathlib import Path
from math import cos, sin, radians
from psd_tools import PSDImage
from psd_tools.constants import Tag, BlendMode
from psd_tools.psd.descriptor import DescriptorBlock

folder = Path("output/playwright")
base = PSDImage.open(folder / "repair-source.psd")
with (folder / 'sea.grd').open('rb') as f:
    assert f.read(6) == b'8BGR\0\x05'
    book = DescriptorBlock.read(f)
    assert f.read() == b''
assert len(book[b'GrdL']) == 1
preset = book[b'GrdL'][0][b'Grad']
assert preset.classID == b'Grdn'
assert preset[b'Nm  '].value.rstrip('\0') == '海面'
ggr = (folder / 'sea.ggr').read_text().splitlines()
assert ggr[:3] == ['GIMP Gradient', 'Name: 海面', '256']
assert len(ggr) == 259 and all(len(line.split()) == 15 for line in ggr[3:])
for filename in ["ramp.psd", "ramp-updated.psd"]:
    p = PSDImage.open(folder / filename)
    assert len(p) == 2
    assert [(c.compression, c.data) for c in p[0]._channels] == [(c.compression, c.data) for c in base[0]._channels]
    top = p[1]
    assert top.kind == 'gradientfill' and top.name == '海面'
    assert top.blend_mode == BlendMode.SOFT_LIGHT and top.opacity == 189
    g = top._record.tagged_blocks.get_data(Tag.GRADIENT_FILL_SETTING)
    assert g[b'Type'].enum == b'Rdl '
    angle = radians(g[b'Angl'].value)
    x = (g[b'Ofst'][b'Hrzn'].value / 100 + .5) * p.width
    y = (g[b'Ofst'][b'Vrtc'].value / 100 + .5) * p.height
    length = min(p.width/abs(cos(angle)), p.height/abs(sin(angle))) * g[b'Scl '].value / 200
    line = [round(x), round(y), round(x+cos(angle)*length), round(y-sin(angle)*length)]
    assert line == [120, 100, 442, 270], line
    for ramp in (g[b'Grad'], preset):
        colors, alpha = ramp[b'Clrs'], ramp[b'Trns']
        assert len(colors) == len(alpha) == 5
        assert colors[3][b'Mdpn'].value == 66 and colors[3][b'Lctn'].value == 3482
        assert [colors[3][b'Clr '][k].value for k in [b'Rd  ', b'Grn ', b'Bl  ']] == [66, 196, 182]
        assert alpha[1][b'Opct'].value == 35 and alpha[1][b'Lctn'].value == 778
p = PSDImage.open(folder / "bucket.psd")
assert len(p) == 1
image = p[0].topil().convert("RGBA")
for x, y in [(115,110),(304,112),(351,144)]:
    assert image.getpixel((x,y)) == (65,104,215,255)
assert image.getpixel((174,116))[3] == 0
assert image.getpixel((350,152)) == (255,255,255,255)
assert image.getpixel((452,117)) == base[0].topil().convert('RGBA').getpixel((452,117))
print("GRD, GGR, GdFl points and stops, original channel bytes, bucket, magic erase, stroke and pattern verified.")
