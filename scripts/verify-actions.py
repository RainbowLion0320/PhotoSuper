"""Use psd-tools to verify each saved action job outside the JS editor."""
from pathlib import Path
import logging
import json
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def verify(item, directory):
    if item.get("skipped"):
        return {"skipped": item["skipped"]}
    if item.get("error"):
        raise ValueError(item["error"])
    assert Path(item["name"]).name == item["name"]
    a = PSDImage.open(item["file"])
    b = PSDImage.open(directory / item["name"])
    assert (a.size, a.version, a.color_mode, a.depth) == (b.size, b.version, b.color_mode, b.depth)
    assert len(b._record.image_data.get_data(b._record.header)) == b.channels
    original, updated = list(a.descendants()), list(b.descendants())
    assert len(updated) == max(1, len(original)) + 3
    channels = 0
    for old, new in zip(original, updated):
        assert (old.name, old.kind, old.layer_id) == (new.name, new.kind, new.layer_id)
        assert [(p.compression, p.data) for p in old._channels] == [(p.compression, p.data) for p in new._channels]
        channels += len(old._channels)
    group = b[-1]
    assert group.kind == "group" and group.name == "Action result" and len(group) == 2
    assert group[0].name == item["params"]["label"] and group[0].opacity == 153
    assert group[0].bbox == (0, 0, 6, 5)
    assert group[1].kind == "type" and group[1].text == item["params"]["message"]
    return {"ok": True, "planes": channels, "high": b.depth > 8, "large": b.version == 2}


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    root, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = verify(row, root)
        except Exception as error:
            result = {"error": str(error) or type(error).__name__}
        print(json.dumps({"file": row["file"], **result}))
