"""Independently check the migration UI and optional Photoshop return copy."""
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.getLogger('psd_tools').setLevel(logging.ERROR)
TYPES.pop(1074, None)
base = Path('output/playwright')
manifest = base / 'migration-audit.json'
audit = json.loads(manifest.read_text(encoding='utf8'))
assert 'private_external' not in manifest.read_text(encoding='utf8')
assert audit['roundtrip']['structure']['count'] == 0
assert audit['roundtrip']['metrics']['changed'] == 0
assert audit['stats']['missingFonts'] == 1
assert audit['stats']['linked'] == audit['stats']['embedded'] == 1
assert audit['stats']['protected'] == 2
assert (base / 'Seal.psb').read_bytes() == (base / 'migration-asset.psb').read_bytes()

def check(file, original=False, native=False):
    doc = PSDImage.open(file)
    assert doc.depth == 16 and doc.size == (420, 264)
    layers = list(doc.descendants())
    assert len(layers) == 8
    text = {l.name: l for l in layers if l.kind == 'type'}
    assert len(text) == 3 and text['ALPINE'].text == 'ALPINE'
    for name in ['MONTE', 'STUDIO']:
        layer = text[name]
        assert layer.text == ('PS EDIT ' if native else '') + name
        style = layer.engine_dict['StyleRun']['RunArray'][0]['StyleSheet']['StyleSheetData']
        font = layer.resource_dict['FontSet'][int(style['Font'])]['Name'].value
        assert font == ('AbsentSuperTest-Bold' if original else 'Arial-BoldMT'), font
    assets = [l.smart_object for l in layers if l.kind == 'smartobject']
    assert len(assets) == 3
    assert [a.filename for a in assets if a.kind == 'external'] == ['Banner.psb']
    embedded = [a for a in assets if a.kind == 'data']
    assert len(embedded) == 2 and len({a.unique_id for a in embedded}) == 1
    assert all(a.data == (base / 'Seal.psb').read_bytes() for a in embedded)
    print(file.name, '16-bit, 3 live type layers, 1 link, 2 shared placements, embedded bytes verified')

check(base / 'migration.psd', original=True)
check(base / 'migration-adobe16.psd')
for path in sys.argv[1:]:
    check(Path(path), native=True)
