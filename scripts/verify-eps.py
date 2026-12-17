"""Read generated EPS/DCS as data only. Compare against psd-tools without PostScript."""
import base64
import io
import json
import logging
from pathlib import Path
import re
import struct
import sys
import zipfile

import numpy as np
from PIL import Image
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def eps(data):
    if data.startswith(b'\xc5\xd0\xd3\xc6'):
        start, length, _, _, thumb, count = struct.unpack_from('<IIIIII', data, 4)
        assert start == 30 and start + length == thumb and thumb + count == len(data)
        image = Image.open(io.BytesIO(data[thumb:]))
        image.load()
        assert image.mode == 'RGB'
        return data[start:thumb]
    return data


def pixels(data):
    data = eps(data)
    assert data.startswith(b'%!PS-Adobe-3.0 EPSF-3.0\n')
    match = re.search(rb'%ImageData: (\d+) (\d+) ([18]) ([1-4]) 0 (\d+) ([127]) "beginimage"\n', data)
    w, h, depth, model, stride, encoding = map(int, match.groups())
    count = 3 if model == 2 else model
    expected = h * ((w * depth + 7) // 8)
    marker = re.search(rb'%%BeginData: (\d+) (?:Hex|ASCII|Binary) Bytes\n', data)
    section = data[marker.end():marker.end() + int(marker[1])]
    assert data[marker.end() + len(section):].startswith(b'%%EndData\n')
    assert section.startswith(b'beginimage\n')
    raw = section[11:]
    if encoding == 2:
        assert raw.endswith(b'>\n')
        buf = bytes.fromhex(raw[:-2].decode('ascii'))
    elif encoding == 7:
        buf = base64.a85decode(raw.strip(), adobe=True)
    else:
        assert raw.endswith(b'\n')
        buf = raw[:-1]
    assert len(buf) == count * expected
    assert stride == (w * depth + 7) // 8
    array = np.frombuffer(buf, 'u1').reshape(h, count, stride)
    # EPS uses coverage, PSD uses inverted CMYK and black=1 bitmaps.
    # Verify the actual image dictionary instead of assuming one polarity.
    if model == 4 or depth == 1:
        decode = re.search(rb'/Decode\s*\[([01\s]+)\]', data[:marker.start()])
        values = [int(v) for v in decode.group(1).split()]
        assert len(values) == 2 * count
        array = array.copy()
        for index in range(count):
            pair = values[2 * index:2 * index + 2]
            assert pair in ([0, 1], [1, 0])
            if pair == [0, 1]:
                array[:, index, :] ^= 255
    return [array[:, i, :].tobytes() for i in range(count)]


def plates(data):
    if data[:4] == b'PK\x03\x04':
        with zipfile.ZipFile(io.BytesIO(data)) as file:
            assert not file.testzip()
            master = eps(file.read('separation.eps'))
            names = re.findall(rb'%%(?:PlateFile: .+ EPS Local |(?:Cyan|Magenta|Yellow|Black)Plate: )([^\n]+)', master)
            assert len(names) == len(file.namelist()) - 1
            return [pixels(file.read(name.decode()))[0] for name in names]
    master = eps(data)
    records = re.findall(rb'^%%PlateFile: .+ EPS #(\d+) (\d+)$', master, re.MULTILINE)
    if not records:
        return pixels(master)
    out = []
    end = int(records[0][0])
    for offset, length in records:
        assert int(offset) == end
        part = data[end:end + int(length)]
        assert len(part) == int(length) and part.endswith(b'%%EOF\n')
        sample, = pixels(part)
        out.append(sample)
        end += int(length)
    assert end == len(master) + (30 if data != master else 0)
    return out


def merged(psd):
    doc = PSDImage.open(psd)
    return doc._record.image_data.get_data(doc._record.header)


def verify(row, directory):
    assert row.get('ok'), row.get('error')
    assert re.fullmatch(r'[0-9a-f]{64}', row['name'])
    dest = directory / row['name']
    raw = dest.with_suffix('.eps').read_bytes()
    data = plates(raw)
    recovered = merged(dest.with_suffix('.psd'))
    assert len(data) == len(recovered) == row['verified']
    for i, (plane, plane2) in enumerate(zip(data, recovered)):
        assert plane == plane2, f'Plate {i}'
    same_mode = not row['conversions'] and not row['rebuilt']
    matched = 0
    if same_mode:
        original = merged(row['file'])
        count = {'Bitmap': 1, 'Grayscale': 1, 'CMYK': 4, 'Lab': 3, 'RGB': 3}.get(row['mode'], 0)
        for i, plane in enumerate(data[:count]):
            values = np.frombuffer(original[i], 'u1').copy()
            if row['whiteMatte']:
                values[np.frombuffer(original[count], 'u1') == 0] = 128 if row['mode'] == 'Lab' and i else 255
            assert plane == values.tobytes(), f'Original plane {i}'
            matched += 1
    return {'ok': True, 'planes': len(data), 'dcs': bool(row['plates']),
            'original': matched, 'size': sum(map(len, data)), 'converted': bool(row['conversions'])}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        try:
            result = verify(item, root)
        except Exception as error:
            result = {'error': str(error) or type(error).__name__}
        print(json.dumps({'file': item['file'], **result}), flush=True)
