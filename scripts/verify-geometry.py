"""Verify independent PSD/PSB readers and original sample permutations.
Run after geometry-roundtrip.js with its directory and JSONL output paths.
"""
import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def plane(data, width, height, depth):
    if depth == 1:
        rows = np.frombuffer(data, dtype=np.uint8).reshape(height, -1)
        return np.unpackbits(rows, axis=1)[:, :width]
    # Compare the bit patterns, including NaN payloads and signed zero.
    return np.frombuffer(data, dtype="V%d" % (depth // 8)).reshape(height, width)


def read_channels(layer, header):
    channels = {}
    record = layer._record
    width = record.right - record.left
    height = record.bottom - record.top
    if width <= 0 or height <= 0:
        return channels
    for channel, info in zip(layer._channels, record.channel_info):
        if info.id < -1 or info.length <= 2:
            continue
        data = channel.get_data(width, height, header.depth, header.version)
        channels[info.id] = plane(data, width, height, header.depth)
    return channels


def check(original, saved, row, action, item):
    a = original._record.header
    b = saved._record.header
    assert a.version == b.version and a.depth == b.depth and a.color_mode == b.color_mode, "header"
    assert list(saved.size) == {"crop": row["cropRect"][2:], "rotate": row["rotatedSize"],
                               "resize": row["resizedSize"]}[action], "size"
    first, second = list(original.descendants()), list(saved.descendants())
    fixed = row["mode"] in ["Bitmap", "Indexed", "Multichannel"]
    if fixed:
        assert not first and not second, "fixed channel file has layers"
    else:
        assert len(second) == max(len(first), 1), ("count", len(first), len(second))
    if action == "resize":
        info = saved.image_resources.get_data(1005)
        assert info and info.horizontal == info.vertical == 300 * 65536, "resolution"

    def orient(p):
        if action == "crop":
            x, y, w, h = row["cropRect"]
            return p[y:y+h, x:x+w]
        return np.rot90(p, -1)

    count = 0
    for l, r in zip(first, second):
        assert l.layer_id == r.layer_id and l.name == r.name, "identity"
        assert (l.kind, l.visible, l.opacity, l.blend_mode) == (r.kind, r.visible, r.opacity, r.blend_mode), "properties"
        point = l.tagged_blocks.get_data(b"fxrp")
        if point is not None:
            x, y = point
            if action == "crop":
                expected = (x-row["cropRect"][0], y-row["cropRect"][1])
            elif action == "rotate":
                expected = (a.height-y, x)
            else:
                expected = (x*b.width/a.width, y*b.height/a.height)
            result = r.tagged_blocks.get_data(b"fxrp")
            assert result is not None and np.allclose(list(result), expected, atol=1e-6, rtol=0), "effect anchor"
            item["anchors"] += 1
        if l.kind == "type":
            assert l.text == r.text, "text"
        if l.has_vector_mask():
            assert r.has_vector_mask(), "lost vector"
        if l.has_mask() and l.mask.width and l.mask.height:
            assert r.has_mask(), "lost mask"
        if l.kind != "pixel":
            continue
        post = read_channels(r, b)
        if action == "resize":
            continue
        pre = read_channels(l, a)
        if not pre:
            continue
        if action == "crop":
            x, y = row["cropRect"][:2]
            assert (r.left, r.top) == (l.left-x, l.top-y), "crop offset"
        if action == "rotate":
            assert (r.left, r.top) == (a.height-l.bottom, l.left), "rotation offset"
        for channel, data in pre.items():
            expected = np.rot90(data, -1) if action == "rotate" else data
            assert channel in post and np.array_equal(post[channel], expected), ("layer data", l.name, channel)
            count += 1
    result = saved._record.image_data.get_data(b)
    assert len(result) == saved.channels, "merged channel count"
    for data in result:
        assert len(data) == ((b.width * b.depth + 7) // 8) * b.height, "merged channel dimensions"
    if action in ("rotate", "crop") and (row.get("exact") or fixed):
        old = original._record.image_data.get_data(a)
        for channel, (x, y) in enumerate(zip(old, result)):
            expected = orient(plane(x, a.width, a.height, a.depth))
            actual = plane(y, b.width, b.height, b.depth)
            assert np.array_equal(expected, actual), ("merged data", channel)
            count += 1
    return count


def main():
    if not __debug__:
        raise RuntimeError("requires Python assertions")
    folder = Path(sys.argv[1])
    for line in Path(sys.argv[2]).read_text().splitlines():
        row = json.loads(line)
        item = {"file": row["file"], "verifiedPlanes": 0, "anchors": 0}
        try:
            original = PSDImage.open(row["file"])
            for action in ["crop", "rotate", "resize"]:
                filename = row.get(action+"File")
                if not filename:
                    continue
                try:
                    assert Path(filename).name == filename
                    changed = PSDImage.open(folder / filename)
                    item["verifiedPlanes"] += check(original, changed, row, action, item)
                    item[action] = True
                except Exception as e:
                    item[action+"Error"] = type(e).__name__+" "+str(e)[:200]
        except Exception as e:
            item["error"] = type(e).__name__+" "+str(e)[:200]
        print(json.dumps(item, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
