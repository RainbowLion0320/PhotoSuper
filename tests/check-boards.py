"""Read browser.artboards.js outputs using psd-tools, including the two ZIP members."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from psd_tools import PSDImage

root = Path('output/playwright')


def records(psd, count):
    assert len(psd) == count
    assert all(b.kind == 'artboard' for b in psd)
    assert int(psd._record.layer_and_mask_information.tagged_blocks.get_data(b'artd')[b'Cnt ']) == count
    assert len({l.layer_id for l in psd.descendants()}) == len(list(psd.descendants()))


def descriptions(board):
    return [(a.kind, a.name, a.text if a.kind == 'type' else '') for a in board.descendants()]


def guide_indices(board):
    return list(map(int, board.tagged_blocks.get_data(b'artb')[b'guideIndeces']))


def check():
    psd = PSDImage.open(root / 'boards.psd')
    records(psd, 2)
    left, right = psd
    assert psd.size == (2512, 1120)
    assert left.bbox == (0, 0, 1536, 1024)
    assert right.bbox == (1632, 0, 2512, 1120)
    assert left.name == 'Alps · 横版' and right.name == 'Alps · 竖版'
    assert descriptions(left) == descriptions(right)
    assert len([l for l in right.descendants() if l.kind == 'type']) == 5
    assert right[0].bbox == (1432, 0, 3112, 1120)
    assert right[-1].text == 'Dolomiti'
    assert abs(right[-1].transform[0] / left[-1].transform[0] - 880/1536) < 1e-5
    assert not guide_indices(left) and guide_indices(right) == list(range(5))
    with ZipFile(root / 'boards.zip') as z:
        assert len(z.namelist()) == 2
        for name, board in zip(z.namelist(), psd):
            assert name.endswith(board.name + '.psd')
            saved = PSDImage.open(BytesIO(z.read(name)))
            records(saved, 1)
            assert saved.size == (board.width, board.height)
            assert saved[0].bbox == (0, 0, board.width, board.height)
            assert descriptions(saved[0]) == descriptions(board)
            assert guide_indices(saved[0]) == guide_indices(board)
            assert saved[0][0].left == board[0].left - board.left
    psb = PSDImage.open(root / 'boards.psb')
    records(psb, 2)
    assert psb._record.header.version == 2
    assert psb[1].name == '中文 · 名片'
    assert psb[1].bbox == (336, 0, 576, 300)
    assert psb.topil().getpixel((440, 150))[:3] == (18, 120, 89)
    print('Editable artboards, anchored type, scoped guides, PSB and individual layered exports verified.')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('requires Python assertions')
    check()
