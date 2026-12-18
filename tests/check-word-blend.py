"""Compare editable 16-bit layers and merged planes after two independent opens."""
import hashlib
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
rows = json.loads((root / 'input' / 'cases.json').read_text(encoding='utf8'))
expected = {
    160: (8847360, '8b6908f7af563d286ae05b67554530554a819b1f1d01c3dcf6716cb3c84c89c3'),
    156: (9797632, '9a34189c14eb800f986a946111413b9d698f2309129c54fcbfb2936cf7908deb'),
    94: (5898240, 'f498f4595ec2fd8b193bb9e6cbc3a853aa2ddd9cacd08499f523c408155e6096'),
    4: (12288, 'dc70405558ac9cb7d6d4e43bc5b2cda5f0ec87d4e5e6651fd087c81ead41cb71'),
}
if not __debug__ or len(rows) not in expected or len(rows) != len({r['file'] for r in rows}):
    raise ValueError('Expected a complete series and enabled assertions')


def read(path, row):
    doc = PSDImage.open(path)
    assert doc.depth == 16, path
    if 'args' in row:
        fill, opacity, shapes, clear, *extra = row['args']
        channels = {'RGB': 3, 'CMYK': 4, 'Grayscale': 1}[extra[0] if extra else 'RGB']
        assert doc.size == (256, 64) and doc.channels == channels + int(clear), path
        assert len(doc) == 2 and all(l.visible and l.kind == 'pixel' for l in doc), path
        assert doc[-1].fill_opacity == fill and doc[-1].opacity == opacity, path
        assert doc[-1].has_mask() == (len(extra) > 1 and extra[1]), path
        assert doc[-1].tagged_blocks.get_data(b'tsly', True) == shapes, path
    else:
        assert doc.size == (256, 4) and doc.channels == 3 and len(doc) == 256, path
        for i, layer in enumerate(doc[1:], 1):
            assert layer.visible and (layer.opacity if 'opacity' in path.name else layer.fill_opacity) == i, path
    data = b''.join(doc._record.image_data.get_data(doc._record.header))
    assert len(data) == 2 * doc.width * doc.height * doc.channels, path
    return doc[-1].blend_mode, data


digest = hashlib.sha256()
count = 0
for row in rows:
    name = row['file']
    result = read(root / 'returned' / name, row)
    assert result == read(root / 'input' / name, row), name + ' first save'
    assert result == read(root / 'redraw' / name, row), name + ' forced redraw'
    digest.update(name.encode('ascii'))
    digest.update(result[1])
    count += len(result[1]) // 2
assert (count, digest.hexdigest()) == expected[len(rows)]
print(f'{len(rows)} editable 16-bit files, {count} exact samples before and after Photoshop')
