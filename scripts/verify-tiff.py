"""Read the rendered TIFF with tifffile and compare 37724 planes to psd-tools.
The independent walker also handles PSB's V0002 envelope and mixed size fields.
"""
from pathlib import Path
from struct import unpack_from
import logging
import json
import sys

import numpy as np
import tifffile
from psd_tools import PSDImage
from psd_tools.constants import Tag

logging.disable(logging.CRITICAL)
WIDE = set('LMsk Lr16 Lr32 Layr Mt16 Mt32 Mtrn Alph FMsk lnk2 FEid FXid PxSD cinf'.split())


def layers(data, order, src):
    assert data[:36] == (b'Adobe Photoshop Document Data V0002\0' if src.version == 2
                         else b'Adobe Photoshop Document Data Block\0')
    cur = 36

    def get(code):
        nonlocal cur
        count = {'H':2, 'h':2, 'I':4, 'Q':8, 'i':4}[code]
        cur += count
        assert cur <= len(data)
        return unpack_from(order + code, data, cur-count)[0]

    def key():
        nonlocal cur
        cur += 4
        b = data[cur-4:cur]
        return (b if order == '>' else b[::-1]).decode('latin1')

    long = 'Q' if src.version == 2 else 'I'
    stats = dict(planes=0, masks=0, types=0, smart=0, vector=0, records=0)
    found = False
    records = list(src._record._iter_layers())
    while cur < len(data):
        signature, tag = key(), key()
        assert signature in ('8BIM','8B64')
        length = get(long if tag in WIDE or signature == '8B64' else 'I')
        block_length = length
        end = cur+block_length
        assert end <= len(data), tag
        if tag in ('Layr', 'Lr16', 'Lr32'):
            assert not found
            found = True
            size = abs(get('h'))
            assert size == len(records), 'layer count'
            stats['records'] = size
            items = []
            for old, pixels in records:
                rect = [get('i') for j in range(4)]
                assert rect == [old.top, old.left, old.bottom, old.right]
                channels = [(get('h'), get(long)) for j in range(get('H'))]
                assert [i for i, n in channels] == [int(c.id) for c in old.channel_info], 'channel IDs'
                items.append((channels, old, pixels))
                assert key() == '8BIM'
                assert key().encode('latin1') == old.blend_mode.value
                assert data[cur] == old.opacity
                cur += 4
                extra = get('I')
                stop = cur + extra
                for _ in range(2):
                    count = get('I')
                    cur += count
                cur += (data[cur]+4)//4*4
                seen = []
                while cur + 12 <= stop:
                    if data[cur] == 0:
                        cur += 1
                        continue
                    sig, k = key(), key()
                    assert sig in ('8BIM','8B64'), 'layer signature'
                    count = get(long if k in WIDE or sig == '8B64' else 'I')
                    seen.append(k)
                    if k == 'luni':
                        n = unpack_from(order+'I', data, cur)[0]
                        encoding = 'utf-16-be' if order == '>' else 'utf-16-le'
                        name = data[cur+4:cur+4+2*n].decode(encoding, 'replace').rstrip('\0')
                        original = old.tagged_blocks.get_data(Tag.UNICODE_LAYER_NAME)
                        if original is not None:
                            assert name == str(original).rstrip('\0'), 'Unicode name'
                    cur += count
                assert cur <= stop, 'layer tag bounds'
                for k in ('TySh', 'Txt2', 'SoLd','SoLE','PlLd','vmsk','vsms','vscg','vstk','lfx2','lmfx','shmd'):
                    if k.encode() in old.tagged_blocks:
                        assert k in seen, k
                stats['types'] += int('TySh' in seen)
                stats['smart'] += int(bool({'SoLd','SoLE','PlLd'} & set(seen)))
                stats['vector'] += int(bool({'vmsk','vsms','vscg'} & set(seen)))
                cur = stop
            for channels, old, pixels in items:
                for (cid, length), channel, dims in zip(channels, pixels, old.channel_sizes, strict=True):
                    if not length:
                        assert not channel.data
                        continue
                    stop = cur + length
                    compression = get('H')
                    assert compression == channel.compression, 'compression'
                    dst = data[cur:stop]
                    if compression == 1 and order == '<' and dst:
                        n = dims[1] * (4 if src.version == 2 else 2)
                        table = np.frombuffer(dst[:n], '<u4' if src.version == 2 else '<u2')
                        dst = table.byteswap().tobytes()+dst[n:]
                    assert dst == channel.data, f'plane {cid} payload'
                    stats['planes'] += 1
                    stats['masks'] += int(cid <= -2)
                    cur = stop
            assert 0 <= end-cur <= 3
        cur = end + (-block_length % 4)
    assert not records or found, 'missing layer stream'
    return stats


def verify(src, item, root, row):
    if item.get('error'):
        raise ValueError(item['error'])
    assert item['identical']
    assert Path(item['name']).name == item['name']
    with tifffile.TiffFile(root/item['name']) as f:
        page = f.pages[0]
        assert f.byteorder == ('<' if item['byteOrder'] == 'little' else '>')
        assert (page.imagewidth, page.imagelength) == src.size
        assert page.bitspersample == src.depth
        a = page.asarray()
        if page.planarconfig == 2 and a.ndim == 3:
            a = np.moveaxis(a, 0, 2)
        if a.ndim == 2:
            a = a[:, :, None]
        assert a.shape[2] == page.samplesperpixel
        stats = {}
        if 37724 in page.tags:
            stats = layers(page.tags[37724].value, f.byteorder, src)
        else:
            assert row['layers'] == 0
        if row['channels'] and not row.get('rebuilt'):
            original = src._record.image_data.get_data(src._record.header)
            inks = 0
            if row['mode']=='Multichannel':
                assert page.photometric == 5 and page.tags[332].value == 2
                inks = page.tags[334].value
                assert len(page.tags[333].value.rstrip('\0').split('\0')) == inks
            for j in range(1, row['channels']+1):
                expected = np.frombuffer(original[-j], {8:'u1',16:'>u2',32:'>f4'}[src.depth])
                if page.samplesperpixel-j < inks:
                    expected = (2**src.depth-1) - expected
                assert np.array_equal(a[:, :, -j].ravel(), expected), 'spot channel'
        for tag in (1039, 1060):
            if tag == 1039 and tag in src.image_resources:
                assert page.tags[34675].value == src.image_resources[tag].data, 'ICC'
        return {'ok': True, 'pixels': src.width*src.height, 'extra': row['channels'],
                'psb': src.version == 2, 'high':src.depth > 8, **stats}


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        source = row['file']
        if 'separated' in row:
            assert Path(row['separated']).name == row['separated']
            source = root / row['separated']
        for item in row.get('items', [{'error':row.get('error','missing')}]):
            try:
                result = verify(PSDImage.open(source), item, root, row)
            except Exception as error:
                result = {'error': str(error) or type(error).__name__}
            print(json.dumps({'file':row['file'],'order':item.get('byteOrder'), **result}))
