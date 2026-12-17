"""Independent cross-check for scripts/pdf-roundtrip.js (pikepdf, pdfium, psd-tools)."""
import json
import logging
import struct
import sys
from pathlib import Path

import numpy as np
import pikepdf
import pypdfium2
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def validate_pdf(row, directory):
    assert row.get('ok'), row.get('error')
    assert Path(row['name']).name == row['name']
    path = directory / row['name']
    recovered = path.with_suffix('.psb' if row['psb'] else '.psd')
    original = Path(row['file'])
    doc = pypdfium2.PdfDocument(path)
    try:
        assert len(doc) == 1
        page = doc[0]
        try:
            size = page.get_size()
            scale = min(1, 320 / max(size))
            bitmap = page.render(scale=scale)
            assert bitmap.width * bitmap.height > 0
            bitmap.close()
        finally:
            page.close()
    finally:
        doc.close()
    with pikepdf.open(path) as file:
        warnings = file.check_pdf_syntax()
        assert not warnings, str(warnings[:2])
        page = file.pages[0]
        if not row['layers']:
            assert page.get('/PieceInfo') is None
            assert len(file.attachments) == 1
            data = list(file.attachments.values())[0].get_file().read_bytes()
            assert data == recovered.read_bytes()
            if not row['rebuilt']:
                assert data == original.read_bytes()
            return {'ok': True, 'attached': True}
        private = page.PieceInfo.AdobePhotoshop.Private
        assert private.RoundTrip and private.SaveTransparency
        layer_data = private.StandardImageFileData.read_bytes()
        assert len(layer_data) == private.StandardImageFileLength
        if row['records']:
            label = b'Lr16' if row['depth'] == 16 else b'Layr'
            assert layer_data[:8] == b'8BIM' + label
            assert struct.unpack_from('>h', layer_data, 12)[0] == row['records']
        image = private.CompositeImage
        assert (image.Width, image.Height, image.BitsPerComponent) == (row['width'], row['height'], row['depth'])
        saved = PSDImage.open(recovered)
        data = saved._record.image_data.get_data(saved._record.header)
        count = {'RGB': 3, 'Grayscale': 1, 'CMYK': 4, 'Lab': 3}[row['mode']]
        samples = np.frombuffer(image.read_bytes(), dtype='>u2' if row['depth'] == 16 else 'u1').reshape(-1, count)
        if row['mode'] == 'CMYK':
            samples = np.bitwise_not(samples).astype(samples.dtype)
        for j in range(count):
            assert samples[:, j].tobytes() == data[j], f'Color plane {j}'
        if '/SMask' in image:
            assert image.SMask.read_bytes() == data[count]
        if '/SpotChannels' in private:
            spots = private.SpotChannels
            assert spots.N == len(spots.XObject.keys())
            for i in range(spots.N):
                assert spots.XObject[f'/Im{i+1}'].read_bytes() in data[count:]
    source = PSDImage.open(original)
    assert (saved.size, saved.depth) == (source.size, source.depth)
    src, out = list(source.descendants()), list(saved.descendants())
    assert len(src) == len(out)
    planes = 0
    for a, b in zip(src, out):
        assert (a.name, a.kind, a.layer_id) == (b.name, b.kind, b.layer_id)
        assert len(a._channels) == len(b._channels)
        for ac, bc in zip(a._channels, b._channels):
            assert ac.compression == bc.compression and ac.data == bc.data
            planes += 1
    return {'ok': True, 'private': True, 'layers': len(src), 'planes': planes,
            'merged': len(data), 'deep': source.depth == 16}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        try:
            result = validate_pdf(item, root)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': item['file'], **result}), flush=True)
