"""Independent streaming check of the 8 GiB two-plane test, no full-frame decoding."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import struct
import sys

from psd_tools import PSDImage
from psd_tools.psd.header import FileHeader
from psd_tools.psd.layer_and_mask import LayerRecord
from psd_tools.psd.linked_layer import LinkedLayer

W, H = 52501, 41000
N = 2 * W * H
X, Y = 52357, 40887


def n(f, size):
    return int.from_bytes(f.read(size), 'big')


def index(f, count):
    hdr = FileHeader.read(f)
    assert (hdr.width, hdr.height, hdr.depth, hdr.version, hdr.channels) == (W, H, 16, 2, 1)
    assert n(f, 4) == 0
    resources = n(f, 4)
    if resources:
        assert count == 2 and 44 <= resources < 1024 * 1024
        data = f.read(resources)
        assert data[:6] == b'8BIM\x04\x0c'
        length = int.from_bytes(data[8:12], 'big')
        assert length + 12 + length % 2 == resources
        from PIL import Image
        with Image.open(BytesIO(data[40:12+length])) as thumbnail:
            assert thumbnail.format == 'JPEG'
            thumbnail.load()
            assert thumbnail.size == struct.unpack('>II', data[16:24])
    length = n(f, 8)
    merged = f.tell() + length
    assert length > 2 ** 32 and n(f, 8) == n(f, 4) == 0
    assert f.read(8) == b'8B64Lr16'
    layer_size = n(f, 8)
    begin = f.tell()
    assert layer_size > 2 ** 32 and n(f, 2) == count
    records = [LayerRecord.read(f, version=2) for _ in range(count)]
    assert records[0].channel_info[0].length == N + 2
    layer = f.tell()
    assert n(f, 2) == 0
    f.seek(N, 1)
    if count == 2:
        top = records[1]
        assert (top.left, top.top, top.right, top.bottom) == (X, Y, X + 128, Y + 96)
        assert top.tagged_blocks.get_data(b'luni').rstrip('\0') == f'区域 {X} · {Y}'
        for c in top.channel_info:
            assert n(f, 2) == 0
            payload = f.read(c.length - 2)
            assert len(payload) == 128 * 96 * 2
            if c.id == -2:
                words = struct.unpack('>12288H', payload)
                assert all(value == (65535 if 1 <= i // 128 < 5 and 2 <= i % 128 < 10 else 0)
                           for i, value in enumerate(words))
    assert f.tell() == begin + layer_size
    f.seek(-layer_size % 4, 1)
    if count == 2:
        assert f.read(8) == b'8B64lnk2'
        size = n(f, 8)
        assert 20 < size < 1024 * 1024
        data = BytesIO(f.read(size))
        asset = LinkedLayer.read(BytesIO(data.read(n(data, 8))))
        embedded = PSDImage.open(BytesIO(asset.data))
        assert embedded.size == (128, 96) and embedded.depth == 16 and len(embedded) == 2
    assert f.tell() == merged
    assert n(f, 2) == 0
    return layer + 2, merged + 2


def match(a, b, length):
    while length:
        k = min(length, 4 * 1024 * 1024)
        before = a.read(k)
        assert len(before) == k and before == b.read(k), (a.tell(), b.tell())
        length -= k


def main(original, result):
    with original.open('rb') as a, result.open('rb') as b:
        old, start = index(a, 1)
        new, after = index(b, 2)
        a.seek(old)
        b.seek(new)
        match(a, b, N)
        a.seek(start)
        b.seek(after)
        done = 0
        for row in range(1, 5):
            off = 2 * ((Y + row) * W + X + 2)
            match(a, b, off - done)
            assert a.read(16) != bytes([255]) * 16
            assert b.read(16) == bytes([255]) * 16
            done = off + 16
        match(a, b, N - done)
        assert not a.read(1) and not b.read(1)
        b.seek(0)
        digest = sha256()
        while data := b.read(4 * 1024 * 1024):
            digest.update(data)
        print("Original plane", N, "unchanged composite bytes", N - 64, "changed samples", 32)
        print("SHA-256", digest.hexdigest())


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError("Enable assertions")
    main(*map(Path, sys.argv[1:]))
