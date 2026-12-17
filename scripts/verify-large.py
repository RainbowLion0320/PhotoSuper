"""Read independent results of large-roundtrip.js using psd-tools."""
from io import BytesIO
from pathlib import Path
import json
import logging
import sys
from psd_tools import PSDImage
from verify_linked import asset

logging.disable(logging.CRITICAL)


def layers(doc):
    info = doc._record._get_layer_info()
    return [] if not info or not info.layer_count else list(zip(info.layer_records, info.channel_image_data))


def original_planes(before, after):
    n = 0
    assert len(after) >= len(before)
    for (a, old), (b, new) in zip(before, after):
        assert (a.top, a.left, a.bottom, a.right) == (b.top, b.left, b.bottom, b.right)
        assert [x.id for x in a.channel_info] == [x.id for x in b.channel_info]
        assert len(old) == len(new)
        for x, y in zip(old, new):
            assert (x.compression, x.data) == (y.compression, y.data), 'old compressed channel changed'
            n += 1
    return n


def check(row, folder):
    def read(name):
        item = row[name]
        assert Path(item).name == item
        other = PSDImage.open(folder / item)
        assert doc._record.header == other._record.header
        return other

    doc = PSDImage.open(row['file'])
    initial = layers(doc)
    assert len(initial) == row['count']
    counts = {}
    if row.get('renamed'):
        d = read('renamed')
        counts['renamePlanes'] = original_planes(initial, layers(d))
        assert doc._record.image_data.data == d._record.image_data.data
        assert any(l.name == '大文档 ✦' for l in d.descendants())
        counts['renamed'] = 1
    if row.get('edited'):
        d = read('edited')
        result = layers(d)
        assert len(result) == len(initial) + row['added']
        counts['planes'] = original_planes(initial, result[1:] if row['wrapped'] else result)
        r = row['region']
        x, y, w, h = (r[k] for k in ('x', 'y', 'width', 'height'))
        if row['added']:
            top = d[-1]
            assert top.bbox == (x, y, x+w, y+h)
            assert top.kind == 'smartobject' and top.has_mask()
            assert top.name == '区域 '+str(x)+' · '+str(y), repr(top.name)
            assert top.mask.bbox == top.bbox
            obj = asset(d, top)
            counts['bounded'] = int(getattr(obj, 'individual', False))
            sub = PSDImage.open(BytesIO(obj.data))
            assert sub.size == (w, h) and sub.depth == d.depth and sub.color_mode == d.color_mode
            assert sub[-1].name == '区域测试'
            counts['smart'] = 1
        a, b = [p._record.image_data.get_data(p._record.header) for p in (doc, d)]
        assert len(a) == len(b) == d.channels
        row_bytes = (doc.width * doc.depth + 7) // 8
        start = x * doc.depth // 8
        end = ((x + min(w, 6)) * doc.depth + 7) // 8
        changed = 0
        for old, new in zip(a, b):
            assert len(new) == len(old)
            assert old[:y*row_bytes] == new[:y*row_bytes]
            tail = (y + min(h, 7))*row_bytes
            assert old[tail:] == new[tail:], "rows below"
            for j in range(y, y + min(h, 7)):
                p = j * row_bytes
                assert new[p:p+start] == old[p:p+start], 'left'
                assert new[p+end:p+row_bytes] == old[p+end:p+row_bytes], 'right'
                if d.depth == 1:
                    for u in range(8*start, 8*end):
                        if u < x or u >= x + min(w, 6):
                            assert not ((new[p+u//8] ^ old[p+u//8]) & (128 >> u%8))
                changed += new[p+start:p+end] != old[p+start:p+end]
        assert changed == row['rows'], 'changed rows'
        counts.update(merged=len(a), edited=1, rows=changed)
    assert counts
    return dict(ok=True, **counts)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable Python assertions')
    for line in Path(sys.argv[2]).read_text().splitlines():
        row = json.loads(line)
        result = {'file': row['file']}
        try:
            assert row.get('ok'), row.get('error')
            result.update(check(row, Path(sys.argv[1])))
        except Exception as e:
            import traceback
            result['error'] = f'{type(e).__name__} at {traceback.extract_tb(e.__traceback__)[-1].lineno} {str(e)[:100]}'
        print(json.dumps(result, ensure_ascii=False), flush=True)
