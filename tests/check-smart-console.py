"""Independent structural check for browser.smart-console.js."""
from io import BytesIO
from pathlib import Path
from psd_tools import PSDImage

host = PSDImage.open(Path('output/playwright/smart-console.psd'))
title, reflection = host[-2:]
assert (title.name, reflection.name) == ('Title', 'Reflection')
a, b = title.smart_object, reflection.smart_object
assert a.unique_id == b.unique_id
assert a.data == b.data
inner = PSDImage.open(BytesIO(a.data))
assert len(inner) == 1 and inner[0].text == 'Light'
assert b.transform_box[1] == 465 and b.transform_box[-1] == 465 - host.height
filters = reflection.tagged_blocks.get_data(b'SoLd').data[b'filterFX'][b'filterFXList']
assert len(filters) == 1 and float(filters[0][b'Fltr'][b'Rds ']) == 6
print('Embedded editable text, shared data, flipped placement, blur parameters verified')
