"""Independent PSD to PSB channel comparison using psd-tools.
Feed version-roundtrip.js outputs with Python assertions enabled.
"""
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def native(psd):
    info = psd._record._get_layer_info()
    if not info or not info.layer_count:
        return []
    assert abs(info.layer_count) == len(info.layer_records) == len(info.channel_image_data)
    return list(zip(info.layer_records, info.channel_image_data))


def check(row, folder):
    def load(key):
        name = row[key]
        assert name == Path(name).name
        return PSDImage.open(folder / name)

    source = PSDImage.open(row['file'])
    converted = load("converted")
    edited = load("edited")
    a, b, c = [p._record.header for p in (source, converted, edited)]
    assert b.version == 3 - a.version and c.version == a.version
    for x in (b, c):
        assert (x.width, x.height, x.depth, x.color_mode) == (a.width, a.height, a.depth, a.color_mode)
    assert a.channels == b.channels
    original = source._record.image_data
    second = converted._record.image_data
    if row['incomplete']:
        assert original.compression == second.compression and original.data == second.data
        merged = 0
    else:
        first = original.get_data(a)
        assert len(first) == a.channels and first == second.get_data(b), "composite"
        merged = a.channels
    initial, other = native(source), native(converted)
    assert len(initial) == row['layers'] == len(other)
    assert [(l.kind, l.name, l.layer_id) for l in source.descendants()] == [
        (l.kind, l.name, l.layer_id) for l in converted.descendants()]
    count = masks = raw = empty = 0
    for (r, channels), (t, new) in zip(initial, other):
        assert r.channel_sizes == t.channel_sizes
        assert [k.id for k in r.channel_info] == [k.id for k in t.channel_info]
        assert len(channels) == len(new) == len(r.channel_sizes)
        for ch, x, y, (w, h) in zip(r.channel_info, channels, new, r.channel_sizes):
            if x.data and w and h:
                pixels = x.get_data(w, h, a.depth, a.version)
                assert pixels == y.get_data(w, h, b.depth, b.version), "layer samples"
                assert len(pixels) == ((w * a.depth + 7) // 8) * h
                raw += len(pixels)
                masks += int(ch.id in (-2, -3))
                count += 1
            else:
                assert x.compression == y.compression and x.data == y.data
                empty += 1
    if not row['flat']:
        assert any(l.name == "换版 ✧" for l in edited.descendants()), "edited name"
        returned = native(edited)
        if initial:
            assert len(initial) == len(returned)
            for (_, x), (_, y) in zip(initial, returned):
                assert [(ch.compression, ch.data) for ch in x] == [(ch.compression, ch.data) for ch in y]
    else:
        assert not native(edited)
        assert len(edited._record.image_data.get_data(c)) == c.channels
    return dict(merged=merged, planes=count, empty=empty, masks=masks, uncompressed=raw,
                layers=len(initial), bytesEqual=row["identity"], ok=True)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    for line in Path(sys.argv[2]).read_text().splitlines():
        item = json.loads(line)
        result = {"file": item["file"]}
        try:
            assert item.get("ok"), item.get("error")
            result.update(check(item, Path(sys.argv[1])))
        except Exception as exc:
            import traceback
            result["error"] = f'{type(exc).__name__} at {traceback.extract_tb(exc.__traceback__)[-1].lineno} {str(exc)[:200]}'
        print(json.dumps(result, ensure_ascii=False), flush=True)
