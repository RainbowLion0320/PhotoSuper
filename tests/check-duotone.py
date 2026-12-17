"""Verify the files downloaded by browser.duotone.js without using the editor."""
from pathlib import Path
import struct
from psd_tools import PSDImage

root = Path('output/playwright')
base = (root / 'duo-tritone.psd').read_bytes()
assert base == (root / 'duo-undo.psd').read_bytes() == (root / 'duo-reload.psd').read_bytes()
doc, updated, plates = [PSDImage.open(root / ('duo-' + k + '.psd'))
                         for k in ('tritone', 'curve', 'plates')]
assert doc.color_mode == updated.color_mode == 8
assert doc.channels == 1 and doc.depth == 8
record = doc._record.color_mode_data.value
assert record == (root / 'duo-tritone.ado').read_bytes()
assert len(record) == 524 and struct.unpack_from('>HH', record) == (1, 3)
assert struct.unpack_from('>64p', record, 44 + 2 * 64)[0] == b'Ochre'
assert struct.unpack_from('>h', record, 312 + 56)[0] == 485
# Photoshop 27.4 reopens and writes #432128 using its inclusive 0..32768 scale.
# Compute the canonical 16-bit file words independently of the JS writer.
def ink_word(v):
    return round(round(v * 32768 / 255) * 65535 / 32768)


assert struct.unpack_from('>5H', record, 444) == (0, *(ink_word(v) for v in (67, 33, 40)), 0)
assert struct.unpack_from('>h', updated._record.color_mode_data.value, 312)[0] >= 700
assert doc._record.image_data.tobytes() == updated._record.image_data.tobytes()
assert doc.image_resources.get_data(1066) != updated.image_resources.get_data(1066)
assert plates.color_mode == 7 and plates.channels == 3
names = [x.rstrip('\0') for x in plates.image_resources.get_data(1045)]
assert names == ['Black', 'Warm Red', 'Ochre']
values = plates._record.image_data.get_data(plates._record.header)
assert all(len(x) == doc.width * doc.height for x in values)
print('Duotone curves, overprint, ADO preset, history, master plane and three spot plates verified')
