"""Confirm layer structure, native compression and content after a stack transfer."""
from pathlib import Path
import json
import logging
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def inspect(source, folder):
    if "error" in source:
        raise ValueError(source["error"])
    name = source["name"]
    assert Path(name).name == name
    original = PSDImage.open(source["file"])
    edited = PSDImage.open(folder / name)
    a, b = original._record.header, edited._record.header
    assert original.size == edited.size
    assert len(edited._record.image_data.get_data(b)) == edited.channels
    before = [l for l in original.descendants() if l.kind != "artboard"]
    after = list(edited.descendants())[1:]
    ids = [l.layer_id for l in edited.descendants()]
    assert len(ids) == len(set(ids)) and min(ids) > 0, 'layer identity'
    if source["merged"] or not before:
        assert len(after) == 1 and after[0].kind == 'pixel'
        return {"merged": True, "ok": True}
    cross = source.get("cross", False)
    assert (3 - a.version if cross else a.version) == b.version
    assert (a.color_mode, a.depth) == (b.color_mode, b.depth)
    assert len(before) == len(after) == source["layers"], (len(before), len(after), source["layers"])
    planes = text = smart = shapes = masks = 0
    for old, new in zip(before, after):
        assert old.kind == new.kind and old.name == new.name, (old.kind, new.kind, old.name, new.name)
        assert old.opacity == new.opacity and old.visible == new.visible, 'opacity or visibility'
        if old.kind == "type":
            assert old.text == new.text, "text changed"
            text += 1
        if old.kind == "smartobject":
            assert old.smart_object.unique_id != new.smart_object.unique_id
            smart += 1
        if old.has_vector_mask():
            assert new.has_vector_mask()
            shapes += 1
        if old.has_mask():
            assert new.has_mask()
            masks += 1
        for i, channel, (w, h) in zip(old._record.channel_info, old._channels, old._record.channel_sizes):
            match = next(c for j, c in zip(new._record.channel_info, new._channels) if j.id == i.id)
            if cross and channel.data and w and h:
                assert channel.get_data(w, h, a.depth, a.version) == match.get_data(w, h, b.depth, b.version)
            else:
                assert (match.compression, match.data) == (channel.compression, channel.data), 'channel bytes'
            planes += 1
    return {"ok": True, "layers": len(after), "planes": planes, "text": text, "smart": smart,
            "shapes": shapes, "masks": masks, "high": b.depth > 8}


def main():
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    folder, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        source = json.loads(line)
        try:
            result = inspect(source, folder)
        except Exception as e:
            result = {"error": str(e) or repr(e)}
        print(json.dumps({"file": source["file"], **result}))


if __name__ == '__main__':
    main()
