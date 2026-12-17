"""Confirm edits to native layer records using psd-tools 1.28.0."""
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def check(file, source, phase):
    doc = PSDImage.open(file)
    records = doc._record._get_layer_info().layer_records
    for index in source["indices"]:
        row = records[index].tagged_blocks
        assert int(row.get_data(b"lclr")) == 4, "label"
        assert int(row.get_data(b"lspf")) & 4, "position lock"
    if len(source["indices"]) == 2:
        links = doc.image_resources.get_data(1026)
        enabled = doc.image_resources.get_data(1072)
        a, b = source["indices"]
        assert len(links) == len(enabled) == len(records)
        assert links[a] == links[b] != 0 and enabled[a] == 0 and enabled[b] == 1
    if phase == "blend":
        r = records[source["blendIndex"]]
        assert int(r.tagged_blocks.get_data(b"knko")) == 2, "knockout"
        assert int(r.tagged_blocks.get_data(b"infx")) == 1, "inner blending"
        assert int(r.tagged_blocks.get_data(b"tsly")) == 0, "transparency shapes layer"
        assert r.blending_ranges.composite_ranges == [
            (13 * 256 + 44, 229 * 256 + 245),
            (36, 210 * 256 + 255),
        ], "gray ranges"


def main():
    if not __debug__:
        raise RuntimeError("requires Python assertions")
    root, source = map(Path, sys.argv[1:])
    for line in source.read_text().splitlines():
        s = json.loads(line)
        r = {"file": s["file"]}
        try:
            if "error" in s:
                raise ValueError(s["error"])
            if s.get("fixed"):
                r["fixed"] = True
            else:
                for phase in ("props", "blend"):
                    name = s.get(phase + "File")
                    if not name and phase == "blend" and "blendIndex" not in s:
                        continue
                    assert name and Path(name).name == name
                    check(root / name, s, phase)
                    r[phase] = True
        except Exception as e:
            r["error"] = repr(e)
        print(json.dumps(r))


if __name__ == "__main__":
    main()
