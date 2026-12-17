"""Stream the complete multi-region PSB and compare it to the original row by row."""
from pathlib import Path
from io import BytesIO
import struct
import sys
from psd_tools import PSDImage
from psd_tools.compression import decode_rle

if not __debug__:
    raise RuntimeError('Enable assertions')
path = Path('output/playwright')
first = PSDImage.open(path / 'panorama.psb')
second = PSDImage.open(Path(sys.argv[1]) if len(sys.argv) > 1 else path / 'large-chain.psb')
assert first.size == second.size == (18001, 6107)
assert first.version == second.version == 2
assert len(first) == 1 and len(second) == 2
assert second[0].name == first[0].name and second[1].name == '共享校样'
assert second[1].kind == 'smartobject' and second[1].bbox == (420, 341, 546, 433)
child = PSDImage.open(BytesIO(second[1].smart_object.data))
assert child.size == (126, 92) and len(child) == 2
assert child.topil().getpixel((12, 17))[:3] == (34, 187, 136)
assert second[1].mask.topil().getpixel((11, 17)) == 0
assert second[1].mask.topil().getpixel((12, 17)) == 255
changes = [(177, 829, 28, 15, (40, 54, 74)), (180, 834, 34, 25, (222, 128, 80)),
           (432, 358, 57, 30, (34, 187, 136))]


def rows(doc, layer=False):
    blocks = [(channel, 1) for channel in doc[0]._channels] if layer else [(doc._record.image_data, 3)]
    for item, count in blocks:
        assert item.compression == 1
        b = item.data
        n = doc.height * count
        sizes = struct.unpack_from('>%dI' % n, b)
        offset = 4 * n
        for size in sizes:
            yield b[offset:offset+size]
            offset += size
        assert offset == len(b)


def unpack(row):
    return decode_rle(struct.pack('>I', len(row)) + row, first.width, 1, 8, 2)


for direct in (True, False):
    n = 0
    for index, (a, b) in enumerate(zip(rows(first, direct), rows(second, direct), strict=True)):
        plane, y = divmod(index, first.height)
        active = [r for r in changes[:2 if direct else 3] if r[1] <= y < r[1]+r[3]]
        if not active:
            assert a == b, (direct, plane, y)
        else:
            expected = bytearray(unpack(a))
            for x, _, width, _, color in active:
                expected[x:x+width] = bytes([color[plane]]) * width
            assert expected == unpack(b), (direct, plane, y)
        n += 1
    assert n == first.height * 3
print('Verified all 36,642 channel rows. Overlap order, original layer and third embedded edit are intact.')
