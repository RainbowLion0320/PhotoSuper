"""Parse ASL records independently and compare their native effect descriptors."""
import io
import json
import logging
import struct
import sys
from pathlib import Path

from psd_tools import PSDImage
from psd_tools.psd.descriptor import DescriptorBlock
from psd_tools.psd.patterns import Patterns

logging.disable(logging.CRITICAL)


def read_styles(path):
    data = path.read_bytes()
    version, signature, sub, plen = struct.unpack_from('>H4sHI', data)
    assert (version, signature, sub) == (2, b'8BSL', 3)
    pos = 12 + plen
    patterns = {p.pattern_id: p.tobytes() for p in Patterns.frombytes(data[12:pos])} if plen else {}
    count, = struct.unpack_from('>I', data, pos)
    pos += 4
    entries = []
    for _ in range(count):
        length, = struct.unpack_from('>I', data, pos)
        pos += 4
        stream = io.BytesIO(data[pos:pos + length])
        identity = DescriptorBlock.read(stream)
        descriptor = DescriptorBlock.read(stream)
        assert descriptor.classID == b'Styl'
        entries.append((identity[b'Nm  '].value.rstrip('\x00'), descriptor))
        pos += (length + 3) & ~3
    return entries, patterns


def verify(folder, row):
    assert row.get('ok'), row.get('error')
    base = row['name']
    assert Path(base).name == base
    original, patterns = read_styles(Path(row['file']))
    name, style = original[row['index']]
    items, samples = read_styles(folder / (base + '.asl'))
    assert len(items) == 1 and items[0][0] == name
    saved = items[0][1]
    psd = PSDImage.open(folder / (base + '.psd'))
    layer = psd[-1]
    assert layer.name == name
    tags = layer.tagged_blocks
    fx = next((tags.get_data(k) for k in (b'lfx2', b'lmfx', b'lfxs') if k in tags), None)
    src = style.get(b'Lefx')
    if src is not None:
        assert fx is not None
        for k in src:
            assert fx[k].tobytes() == src[k].tobytes(), k
            assert fx[k].tobytes() == saved[b'Lefx'][k].tobytes(), k
    else:
        assert fx is None and b'Lefx' not in saved
    blend = style.get(b'blendOptions', {})
    for key, actual in [(b'Opct', layer.opacity), (b'fillOpacity', layer.fill_opacity)]:
        if key in blend:
            assert abs(blend[key].value * 2.55 - actual) <= 0.50001
            assert abs(saved[b'blendOptions'][key].value * 2.55 - actual) <= 0.50001
    embedded = {}
    for key in (b'Patt', b'Pat2', b'Pat3'):
        embedded.update({p.pattern_id: p.tobytes() for p in psd.tagged_blocks.get_data(key, [])})
    assert embedded == samples
    for ident, data in samples.items():
        assert patterns[ident] == data
    return {'ok': True, 'presets': 1, 'fields': len(src or {}), 'patterns': len(samples)}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        try:
            result = verify(root, item)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': item['file'], 'index': item['index'], **result}))
