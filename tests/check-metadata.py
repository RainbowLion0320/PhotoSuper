"""Check browser.metadata.js outputs with ExifTool and psd-tools."""
import json
from pathlib import Path
import subprocess
import sys
from psd_tools import PSDImage

if not __debug__:
    raise RuntimeError("Enable assertions")
root = Path('output/playwright')
binary = sys.argv[1:] or ['exiftool']
paths = [root / ('metadata' + suffix) for suffix in ['.psd', '.xmp', '-none.jpg', '-rights.png', '-all.webp']]
result = subprocess.run(binary + ['-G1', '-j', '-a', '-s', '-Title', '-Title-en', '-Description-it', '-Creator', '-Rights',
                                  '-Credit', '-GPSLatitude', '-GPSLongitude', '-GPSAltitude', '-Keywords',
                                  '-CurrentIPTCDigest', '-IPTCDigest', '-Validate', *map(str, paths)],
                        stdout=subprocess.PIPE, check=True)
tags = json.loads(result.stdout)
assert len(tags) == 5
for i, a in enumerate(tags):
    assert not any('GPS' in key for key in a)
    assert a['ExifTool:Validate'] == 'OK'
    if i == 2:
        assert not any(key.startswith(('IPTC:', 'XMP-')) for key in a)
        continue
    assert a['XMP-dc:Creator'] == ['A. Lin', '陆韵', 'K. Xing']
    assert a['XMP-dc:Rights'] == '© A. Lin'
    if i == 3:
        assert 'XMP-dc:Title' not in a
        continue
    assert a['XMP-dc:Title'] == '多洛米蒂 · 第一缕晨光'
    assert a['XMP-dc:Title-en'] == 'First light'
    assert a['XMP-dc:Description-it'] == 'Alba nelle Dolomiti'
assert tags[0]['IPTC:Keywords'] == ['多洛米蒂', '高山', '云海', '清晨']
assert tags[0]['IPTC:Credit'] == 'Studio'
assert tags[0]['Photoshop:IPTCDigest'] == tags[0]['File:CurrentIPTCDigest']
a = PSDImage.open(paths[0])
assert sum(l.kind == 'type' for l in a.descendants()) >= 3
print('Verified XMP, IIM, IPTCDigest, text layers and three raster metadata policies')
