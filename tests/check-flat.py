"""Verify browser output with psd-tools. The original source is an 8-bit RGB landscape."""
from pathlib import Path
from psd_tools import PSDImage
import numpy as np

root = Path('output/playwright')
def load(key):
    return PSDImage.open(root / ('flat-' + key + '.psd'))
def data(p):
    return p._record.image_data.get_data(p._record.header)

a,b,c = map(load, ('indexed','table','table-reload'))
for p in (a,b,c):
    assert p.color_mode == 2 and p.depth == 8 and p.channels == 1
    assert p.image_resources.get_data(1046) == 32
    assert p._record.image_data.tobytes() == a._record.image_data.tobytes()
act = (root / 'flat-export.act').read_bytes()
assert len(act) == 772
assert act[:3] == b'\x30\x40\x60' and act[768:] == b'\x00\x20\x00\x09'
for p in (b,c):
    assert p.image_resources.get_data(1047) == 9
    assert np.frombuffer(p._record.color_mode_data.value, 'u1').reshape(3,256).T.tobytes() == act[:768]
assert b._record.tobytes() == c._record.tobytes()
assert np.count_nonzero(np.frombuffer(data(c)[0], 'u1') == 9) > 100
bitmap, inks, back = map(load, ('bitmap','inks','back'))
assert bitmap.color_mode == 0 and len(data(bitmap)[0]) == bitmap.width*bitmap.height//8
assert inks.color_mode == 7 and inks.channels == 3
assert back.color_mode == 3 and back.channels == 6
assert data(inks) == data(back)[:3] == data(back)[3:]
print('pass', a.width*a.height, 'unchanged indices, exact ACT reload, one-bit halftone, separate source inks')
