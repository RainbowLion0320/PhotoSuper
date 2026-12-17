"""Read roundtrip.js output with psd-tools in a separate process.
Run from the same working directory as roundtrip.js. Never writes PSDs.
"""
import json
import logging
import sys
from pathlib import Path

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def layers(psd):
    return list(psd.descendants())


def check(path, original, op):
    saved = PSDImage.open(path)
    assert original._record.header.version == saved._record.header.version, "version"
    assert original.size == saved.size, "size"
    assert original.depth == saved.depth, "depth"
    assert original.color_mode == saved.color_mode, "mode"
    a, b = layers(original), layers(saved)
    if op == "paint":
        assert not a and not b, "mode cannot contain layers"
    else:
        assert len(b) == max(1, len(a)) + (op == "add"), "layer count"
        assert any(x.name == "验证 🎨" for x in b), "rename"
        if op == "add":
            assert b[-1].name == "Added", "new layer"
        for x, y in zip(a, b):
            assert x.layer_id == y.layer_id, "layer id"
            assert x.kind == y.kind, "layer kind"
            assert x.visible == y.visible, "visibility"
            assert x.opacity == y.opacity, "opacity"
            assert x.blend_mode == y.blend_mode, "blend mode"
            assert len(x._channels) == len(y._channels), "channel count"
            for u, v in zip(x._channels, y._channels):
                assert u.compression == v.compression, "compression"
                assert u.data == v.data, "layer pixels"
    if op == 'rename' and a:
        assert original._record.image_data.data == saved._record.image_data.data, "rename merged bytes"
    else:
        # Exercise the channel decoder even for modes that Pillow cannot display.
        planes = saved._record.image_data.get_data(saved._record.header)
        assert len(planes) == saved.channels, "planes"
        if op == "add" and saved.depth == 8 and saved.color_mode == 3:
            assert tuple(p[0] for p in planes[:3]) == (170, 187, 204), "added visible pixel"


def main():
    if not __debug__:
        raise RuntimeError("run without Python optimization to keep assertions active")
    folder = Path(sys.argv[1])
    for line in Path(sys.argv[2]).read_text().splitlines():
        row = json.loads(line)
        ops = [op for op in ("rename", "add", "paint") if row.get(op + "File")]
        if not ops:
            continue
        result = {"file": row["file"]}
        try:
            source = PSDImage.open(row["file"])
            result["original"] = True
            for op in ops:
                leaf = row[op + "File"]
                assert Path(leaf).name == leaf
                check(folder / leaf, source, op)
                result[op] = True
        except Exception as e:
            result["error"] = type(e).__name__ + ": " + str(e)[:240]
        print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
