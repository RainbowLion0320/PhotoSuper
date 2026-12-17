"""Independent check of the browser and native Mac PSB output."""
from pathlib import Path
from io import BytesIO
import sys

from psd_tools import PSDImage

folder = Path('output/playwright')


def check(path, name, mask_edit=False):
    doc = PSDImage.open(path)
    original = PSDImage.open(folder / 'panorama.psb')
    assert len(doc) == 2 and doc.size == original.size == (18001, 6107)
    assert doc._record.header.version == (2 if path.suffix == '.psb' else 1)
    for x, y in zip(doc[0]._channels, original[0]._channels):
        if path.suffix == '.psb':
            assert x.data == y.data
        else:
            assert x.data[2*doc.height:] == y.data[4*doc.height:]
    assert doc[0].name == '暮色 · 远海'
    patch = doc[1]
    assert patch.name == name and patch.kind == 'smartobject'
    bbox = (11200, 3110, 11580, 3320)
    assert patch.bbox == patch.mask.bbox == bbox
    assert tuple(patch.smart_object.transform_box) == (11200, 3110, 11580, 3110, 11580, 3320, 11200, 3320)
    child = PSDImage.open(BytesIO(patch.smart_object.data))
    assert child.size == (380, 210) and child[1].name == '局部标记'
    assert child.topil().getpixel((20, 14))[:3] == (40, 112, 238)
    assert patch.mask.topil().getpixel((20, 14)) == 255
    assert patch.mask.topil().getpixel((19, 14)) == 0
    if mask_edit:
        before = PSDImage.open(folder / 'large-renamed.psb')[1]
        assert before.smart_object.data == patch.smart_object.data
        mask = before.mask.topil()
        mask.paste(0, (30, 24, 48, 36))
        assert mask.tobytes() == patch.mask.topil().tobytes()
    # Decode one composite plane at a time to keep memory bounded.
    from psd_tools.compression import decode_rle
    behind = []
    for doc_index, image in enumerate((original, doc)):
        b = image._record.image_data.data
        version = image._record.header.version
        stride = 2 * version
        start = stride * image.height * image.channels
        for i, value in enumerate((40, 112, 238)):
            table = b[stride*i*image.height:stride*(i+1)*image.height]
            n = sum(int.from_bytes(table[j:j+stride], 'big') for j in range(0, len(table), stride))
            raw = decode_rle(table + b[start:start+n], image.width, image.height, 8, version)
            if doc_index:
                assert raw[3124 * image.width + 11220] == value
                if mask_edit:
                    assert raw[3134 * image.width + 11230] == behind[i]
                    assert raw[3134 * image.width + 11229] == value
            else:
                behind.append(raw[3134 * image.width + 11230])
            assert raw[0] == (16, 48, 80)[i]
            start += n
            del raw
        assert start == len(b)
    print(path.name, 'original layer, region placement, editable content, mask and composite verified')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError("Enable assertions")
    check(folder / 'large-edited.psb', '可再编辑的局部')
    check(folder / 'large-converted.psd', '可再编辑的局部')
    check(folder / 'large-renamed.psb', '照片区域 🟢')
    check(folder / 'large-mask.psb', '照片区域 🟢', True)
    for arg in sys.argv[1:]:
        check(Path(arg), '可再编辑的局部')
