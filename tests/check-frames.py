"""Compare independently decoded GIF, APNG and PSD from browser.frames.js."""
from pathlib import Path
import runpy
from PIL import Image, ImageSequence
from psd_tools import PSDImage

work = Path("output/playwright")
read = runpy.run_path('scripts/verify-frames.py')['animation']
for name, active in [('frames.psd', 3), ('frames-reopen.psd', 0)]:
    p = PSDImage.open(work / name)
    ids, selected, repeats, delays = read(p)
    assert ids == [1, 3, 4, 2] and active == selected
    assert repeats == 3 and delays == [14, 14, 14, 35]
    assert len(list(p.descendants())) == 8
    title = p[-1]
    assert title.kind == 'type' and title.text == 'Dolomiti'
    meta = title._record.tagged_blocks.get_data(b'shmd')
    states = next(x.data for x in meta if x.key == b'mlst')[b'LaSt']
    by_id = {int(row[b'FrLs'][0]): row for row in states}
    assert [int(by_id[i][b'Ofst'][b'Hrzn']) for i in ids] == ([-30, -20, -10, 0] if active else [0]*4)
    assert [round(by_id[i][b'blendOptions'][b'Opct'].value) for i in ids] == [100, 75, 50, 25]
    if not active:
        flags = next(x.data for x in meta if x.key == b'mdyn')
        assert int(flags) & 1
for filename, loop in [('frames.gif', 2), ('frames.png', 3)]:
    with Image.open(work / filename) as im:
        assert im.n_frames == 4 and im.width == 320
        assert im.info['loop'] == loop
        assert [int(f.info['duration']) for f in ImageSequence.Iterator(im)] == [140, 140, 140, 350]
        assert len({f.convert('RGBA').tobytes() for f in ImageSequence.Iterator(im)}) == 4
print('PSD title, exposure times, offsets, frame order, GIF and APNG verified')
