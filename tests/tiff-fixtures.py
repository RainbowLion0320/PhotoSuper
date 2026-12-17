"""Generate numerical test planes with independent TIFF and Photoshop tag encoders."""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
import psdtags as p
import tifffile as tf

root = Path(sys.argv[1])
root.mkdir(exist_ok=True)
rng = np.random.default_rng(1942)
rows = []


def digest(data):
    data = np.asarray(data)
    return hashlib.sha256(data.astype(data.dtype.newbyteorder('<')).tobytes()).hexdigest()


def write(name, data, **kwargs):
    tf.imwrite(root / name, data, metadata=None, **kwargs)
    sample = tf.imread(root / name)
    if kwargs.get('planarconfig') == 'separate':
        sample = np.moveaxis(sample, 0, 2)
    if sample.ndim == 2:
        sample = sample[:, :, None]
    return sample


def record(name, sample):
    rows.append(dict(name=name, shape=sample.shape,
                     hashes=[digest(sample[..., i]) for i in range(sample.shape[2])]))


for bits, dtype in ((8, 'u1'), (16, 'u2'), (32, 'f4')):
    data = rng.integers(0, 256 if bits == 8 else 65536, size=(63, 87, 5)).astype(dtype)
    if bits == 32:
        data[..., :3] = data[..., :3] * 0.0001 - 0.125
        data[..., 3:] /= 65535
    for order, code in (('<', 'le'), ('>', 'be')):
        for i, compression in enumerate(('zlib', 'packbits', 'lzw', 'none')):
            for separate in (False, True):
                name = f'rgb-{code}-{bits}-{compression}-{int(separate)}.tif'
                arrangement = dict(tile=(32, 32)) if (i % 2 == 0) == separate else dict(rowsperstrip=11)
                sample = write(name, np.moveaxis(data, 2, 0) if separate else data,
                    compression=compression, byteorder=order, photometric='rgb',
                    planarconfig='separate' if separate else 'contig',
                    predictor=(3 if bits == 32 else 2) if compression in ('zlib', 'lzw') else None,
                    extrasamples=['unassalpha', 'unspecified'], resolution=(240, 240),
                    resolutionunit='inch', bigtiff=separate and i == 3, **arrangement)
                record(name, sample)
        layers = []
        for c, item in enumerate(('Under', 'Upper é')):
            rect = p.PsdRectangle(c*4, c*3, c*4+17, c*3+29)
            payload = [p.PsdChannel(p.PsdChannelId(i), p.PsdCompressionType(1+c),
                         np.ascontiguousarray(data[4:21, 4:33, 3 if i == -1 else i]))
                       for i in (-1, 0, 1, 2)]
            layers.append(p.PsdLayer(item, payload, rect, opacity=255-63*c,
                info=[p.PsdString(p.PsdKey.UNICODE_LAYER_NAME, item)]))
        key = {8: p.PsdKey.LAYER, 16:p.PsdKey.LAYER_16, 32:p.PsdKey.LAYER_32}[bits]
        payload = p.TiffImageSourceData(
            p.PsdFormat.BE32BIT if order == '>' else p.PsdFormat.LE32BIT,
            p.PsdLayers(key, layers, has_transparency=True),
            p.PsdUserMask(colorspace=p.PsdColorSpaceType.RGB, components=(0, 65535, 0, 0), opacity=45))
        name = f'layers-{code}-{bits}.tif'
        sample = write(name, data[:, :, :4], photometric='rgb', byteorder=order, extrasamples=['unassalpha'],
                    extratags=[payload.tifftag()], compression='deflate', rowsperstrip=16)
        record(name, sample)
        assert len(p.TiffImageSourceData.fromtiff(root / name).layers) == 2

a = rng.integers(0, 256, size=(23, 51), dtype='u1')
for k, oriented in enumerate((a, a[:, ::-1], a[::-1, ::-1], a[::-1], a.T, a[::-1].T, a[::-1, ::-1].T, a[:, ::-1].T)):
    name = f'orientation-{k+1}.tif'
    write(name, a, extratags=[(274, 3, 1, k+1, False)], compression='lzw')
    record(name, oriented[:, :, None])

for kind in ('miniswhite', 'minisblack'):
    name = kind + '.tif'
    write(name, a < 127, photometric=kind, compression='packbits')
    record(name, np.where(a < 127, 255 if kind == 'minisblack' else 0, 0 if kind == 'minisblack' else 255).astype('u1')[:, :, None])
for bits in (8, 16):
    data = rng.integers(0, 2**bits, (41, 59, 4), dtype='u'+str(bits//8))
    for photo in ['separated', 'cielab']:
        name = f'{photo}-{bits}.tif'
        image = data if photo == 'separated' else data[:, :, :3]
        sample = write(name, image, photometric=photo, compression='lzw', predictor=2, rowsperstrip=15)
        if photo == 'separated':
            sample = (2**bits-1) - sample
        else:
            sample[:, :, 1:] ^= (1 << (bits-1))
        record(name, sample)
name = 'palette.tif'
palette = rng.integers(0, 256, (3, 256), dtype='u2')*257
record(name, write(name, a, photometric='palette', colormap=palette))
with tf.TiffWriter(root / 'pages.tif') as tif:
    for j, dims in enumerate(((19, 23), (14, 24), (40, 17))):
        tif.write(np.full(dims, 8+j, np.uint8), metadata=None, extratags=[(285,2,0,'Page '+str(j+1),False)])
write('jpeg.tif', np.repeat(a[:, :, None], 3, axis=2), compression='jpeg', photometric='rgb')
(root / 'fixtures.json').write_text(json.dumps(rows))
print(len(rows), 'lossless samples plus multipage and JPEG')
