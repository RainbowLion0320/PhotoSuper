"""Check exported presets, PSD adjustment content and ranges without using PhotoSuper."""
import csv
import struct
import sys
from pathlib import Path

from psd_tools import PSDImage


def verify_acv(path, target):
    data = path.read_bytes()
    version, n = struct.unpack_from('>HH', data)
    assert version == 4 and n >= 4
    offset = 4
    points = curves = 0
    for i in range(n):
        count, = struct.unpack_from('>H', data, offset)
        offset += 2
        row = [struct.unpack_from('>HH', data, offset + 4 * j) for j in range(count)]
        offset += 4 * count
        assert 2 <= count <= 19
        if i >= 4:
            assert row == [(0, 0), (255, 255)]
            continue
        assert row == target.data[i] == target.extra[i].points
        curves += 1
        points += count
    assert offset == len(data)
    return curves, points


def verify_browser():
    root = Path('output/playwright')
    source = PSDImage.open(root / 'tone-chart.psd')
    first = PSDImage.open(root / 'tone-result.psd')
    auto = PSDImage.open(root / 'tone-auto.psd')
    assert [l.kind for l in first] == ['pixel', 'curves', 'levels', 'curves', 'curves']
    assert [l.kind for l in auto][-4:] == ['levels', 'levels', 'levels', 'curves']
    for doc in [first, auto]:
        assert [c.data for c in source[0]._channels] == [c.data for c in doc[0]._channels]
        amp = (root / 'tone-pencil.amp').read_bytes()
        assert len(amp) == 4 * 256
        assert amp[256+93] == 157
        for index in [1, 4]:
            table = doc[index].data
            assert table.is_map and table.count_map == 15
            for i in range(4):
                assert list(amp[256*i:256*(i+1)]) == table.data[i] == table.extra[i].points
        alv = (root / 'tone-levels.alv').read_bytes()
        assert struct.unpack_from('>H', alv, 0) == (2,)
        assert struct.unpack_from('>4sHH', alv, 292) == (b'Lvls', 3, 62)
        for i in range(4):
            assert doc[2].data[i].tobytes() == alv[2 + 10*i:12 + 10*i]
        assert doc[2].data[2].gamma == 132
        assert doc[3].data.data[0][1] == (156, 112)
        verify_acv(root / 'tone-point.acv', doc[3].data)
    assert auto[-1].data.is_map and auto[-1].data.count_map == 1
    assert sorted(auto[-1].data.data[0]) == auto[-1].data.data[0]
    with (root / 'tone-range.csv').open(encoding='utf8', newline='') as stream:
        rows = list(csv.DictReader(stream))
    assert 61 < len(rows) < 69
    assert all(int(r['red']) == source.height * 4 for r in rows)
    print('PSD and presets verified, including 4 pencil tables, ACV points and level settings. Range rows:', len(rows))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    if len(sys.argv) == 1:
        verify_browser()
    else:
        for raw in sys.argv[1:]:
            path = Path(raw)
            print(path.name, *verify_acv(path, PSDImage.open(str(path)+'.psd')[-1].data))
