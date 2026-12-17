"""Parse preset bytes independently and compare with the PSD adjustment rows."""
import argparse
import json
import struct
from pathlib import Path
from psd_tools import PSDImage


def layers(path):
    doc = PSDImage.open(path)
    assert doc.topil()
    return [layer for layer in doc if layer.kind != 'pixel']


def rows(hue, selective):
    assert hue.version == 2 and hue.enable == 0
    assert hue.colorization == (-87, 25, 0)
    assert hue.items[3][1] == (18, -34, 13)
    assert len(hue.items) == 6
    assert selective.version == selective.method == 1
    assert selective.data[8] == (0, 0, 0, -17)
    assert len(selective.data) == 10


def test(root, web=False):
    a, b = layers(root / 'hue-ranges.psd')
    rows(a._data, b._data)
    assert a._data.items[0] == [(318, 353, 16, 49), (29, -36, 0)]
    prev, modified = [(root / f'hue-{name}.psd') for name in ('legacy', 'legacy-edit')]
    for file, d in [(prev, 49), (modified, 61)]:
        # psd-tools recognizes the old tag but labels its parent as pixel.
        _, layer, selective = PSDImage.open(file)
        assert b'hue ' in layer.tagged_blocks and b'hue2' not in layer.tagged_blocks
        hue = layer.tagged_blocks.get_data(b'hue ')
        rows(hue, selective._data)
        assert hue.items[0][0][3] == d
    def wire(path):
        raw = path.read_bytes()
        off = raw.index(b'8BIMhue ') + 12
        return raw[off:off + 100]
    old, new = wire(prev), wire(modified)
    assert old[3] == 87 and [i for i in range(100) if old[i] != new[i]] == [23]
    for name, idx in [('green.psd', 2), ('blue.psb', 4), ('red.psd', 0)]:
        adj, = layers(root / ('hue-' + name))
        assert adj._data.items[idx][1] == (-22, 0, 0)
        assert all(v == (0, 0, 0) for j, (_, v) in enumerate(adj._data.items) if j != idx)
    if web:
        hue, selective = [l._data for l in layers(root / 'hue-web.psd')]
        rows(hue, selective)
        ahu = (root / 'hue-export.ahu').read_bytes()
        assert struct.unpack_from('>HBB6h', ahu) == (2, 0, 0, *hue.colorization, *hue.master)
        assert list(struct.iter_unpack('>7h', ahu[16:])) == [(*x, *y) for x, y in hue.items]
        asv = (root / 'hue-export.asv').read_bytes()
        assert struct.unpack_from('>HH', asv) == (1, 1)
        assert list(struct.iter_unpack('>4h', asv[4:])) == selective.data
        action = json.loads((root / 'hue-action.json').read_text())
        target = action['steps'][0]['operation']['auto']
        assert target['method'] == 'dominant' and target['targets'] == [
            dict(rank=1, hue=-22, saturation=0, lightness=0)]
    print('Verified hue, selective color, legacy padding and retargeted 16-bit edits', 'with browser AHU, ASV and recorded action' if web else '')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, nargs='?', default=Path('output/playwright'))
    parser.add_argument('--web', action='store_true')
    args = parser.parse_args()
    test(args.folder, args.web)
