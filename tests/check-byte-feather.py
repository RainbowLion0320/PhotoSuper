"""Compare the original mask channel, fill, and composite with Photoshop."""
from pathlib import Path
from hashlib import sha256
import sys

from psd_tools import PSDImage

root = Path(sys.argv[1])
files = sorted((root / 'input').glob('mask-*.psd'))
if not __debug__ or len(files) != 31:
    raise ValueError('Expected 31 cases and enabled assertions')


def planes(path):
    d = PSDImage.open(path)
    assert d.size == (256, 192) and d.depth == 8 and len(d) == 2, path
    mask = d[1].mask
    assert mask and not mask.disabled, path
    r, g, b = d._record.image_data.get_data(d._record.header)
    assert r == g == b, path
    return r, mask.topil().tobytes()


digest = sha256()
for f in files:
    result = planes(f)
    if (root / 'returned').is_dir():
        assert result == planes(root / 'returned' / f.name), f
    digest.update(f.name.encode('ascii'))
    digest.update(result[0])
assert digest.hexdigest() == 'ec2694f0193d86f23948ce84e013a514a5fc20bfab85744b085124cc887014d7'
print(len(files), '8-bit mask ramps,', len(files) * 256 * 192 * 3, 'matching RGB samples')
