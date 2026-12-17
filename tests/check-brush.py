"""Read exported tips, profile and pressure brush result independently."""
import json
from pathlib import Path
from struct import unpack_from

from PIL import ImageChops, ImageOps
from psd_tools import PSDImage

out = Path('output/playwright')
p = PSDImage.open(out / 'brush.psd')
layer = list(p.descendants())[-1]
assert p.size == (1536, 1024) and layer.kind == "pixel"
alpha = layer.topil().getchannel("A")
assert alpha.getextrema() == (0, 163)
assert ImageChops.difference(alpha, ImageOps.mirror(alpha)).getextrema() == (0, 0)
assert sum(alpha.histogram()[1:]) > 60000
profile = json.loads((out / 'soft.json').read_text())[-1]
assert profile['name'] == 'Studio • Soft 72' and profile['size'] == 72
assert profile['brush']['flow'] == .70 and profile['brush']['hardness'] == .42
b = (out / 'soft.abr').read_bytes()
version, count, kind, size, misc, spacing, n = unpack_from('>HHHIIHI', b)
assert (version, count, kind, size, misc, spacing) == (2, 1, 2, len(b)-10, 0, 9)
t = 20 + 2*n
assert b[20:t].decode('utf-16be').rstrip('\0') == profile['name']
assert unpack_from('>BhhhhiiiiHB', b, t) == (1, 0, 0, 72, 72, 0, 0, 72, 72, 8, 0)
mask = b[t+28:]
assert len(mask) == 72*72
assert mask[0] == 0 and mask[36*72+36] == 255
assert mask == mask[::-1] and len(set(mask)) > 120
print('Mirrored 64% coverage, named ABR bitmap and JSON brush profile verified.')
