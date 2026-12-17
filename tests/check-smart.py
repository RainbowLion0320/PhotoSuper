"""Verify the shared and transformed native smart layers from browser.smart.js."""
from io import BytesIO
from pathlib import Path
from psd_tools import PSDImage

folder = Path('output/playwright')
parent = PSDImage.open(folder / 'smart.psd')
first, second = parent[-2:]
a, b = first.smart_object, second.smart_object
assert a.unique_id == b.unique_id and a.kind == b.kind == 'data'
assert a.data == b.data == (folder / 'updated.psb').read_bytes()
assert first.tagged_blocks.get_data(b'SoLd').data[b'placed'] != second.tagged_blocks.get_data(b'SoLd').data[b'placed']
pos = [float(v) for v in second.tagged_blocks.get_data(b'SoLd').data[b'nonAffineTransform']]
assert abs(pos[0] - 1029) < 3 and abs(pos[1] - 511) < 3
assert pos[2:] == [1396, 578, 1396, 814, 986, 814]
assert first.smart_object.transform_box == (606, 410, 930, 410, 930, 614, 606, 614)
inner = PSDImage.open(BytesIO(a.data))
assert inner._record.header.version == 2 and len(inner) == 4
assert inner[1].kind == 'shape'
assert inner[2].text == 'CORTINA'
assert inner[3].text == 'DOLOMITI   •   2026'
print('psd-tools verified two placements, a shared PSB with editable shape and text, and the free transform')
