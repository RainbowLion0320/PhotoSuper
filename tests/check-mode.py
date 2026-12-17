"""Independently check display data and layered structure from browser.mode.js."""
from pathlib import Path
import numpy as np
from PIL import Image
from psd_tools import PSDImage

root = Path('output/playwright')
lab, hdr, sdr = [PSDImage.open(root / ('mode-'+name+'.psd')) for name in ('lab','hdr','sdr')]
for p, depth, color in [(lab, 16, 9), (hdr, 32, 3), (sdr, 8, 3)]:
    assert (p.depth, p.color_mode, p.size) == (depth, color, (1536, 1024))
    assert len(p._record.image_data.get_data(p._record.header)) == p.channels


def structure(p):
    return [(q.name, q.layer_id, q.kind, q.bbox, q.text if q.kind=='type' else None) for q in p.descendants()]


assert structure(lab) == structure(hdr)
assert len(structure(lab)) == 8
assert sum(q.kind == 'type' for q in hdr.descendants()) == 5
assert len(sdr) <= 1
base = hdr[0]
expected = np.asarray(Image.open('assets/landscape.png').convert('RGB'), float)
for c, info in zip(base._channels, base._record.channel_info):
    if info.id < 0:
        continue
    payload = c.get_data(base.width, base.height, hdr.depth, hdr.version)
    raw = np.frombuffer(payload, '>f4').reshape(base.height, base.width)
    assert np.isfinite(raw).all() and raw.min() >= 0
    delta = np.abs(expected[:, :, info.id] - 255 * raw**(1/2.2))
    print('channel', info.id, 'mean', round(float(delta.mean()), 4), 'peak', round(float(delta.max()), 3))
    assert delta.mean() < .15 and delta.max() < 3
print('pass', len(structure(lab)), 'layers including five type layers, Lab 16 to linear RGB 32 and SDR copy')
