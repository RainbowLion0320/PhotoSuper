"""Independently check sparse TySh, PhotoSuper pixels and optional Photoshop type edits."""

import json
import sys
from pathlib import Path

from psd_tools import PSDImage

root = Path(sys.argv[1])
rows = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(rows) == len(set(r["file"] for r in rows)) == 28
host = "--host" in sys.argv


def info(doc):
    assert len(doc) == 2 and doc[1].kind == "type"
    layer = doc[1]
    styles = layer.engine_dict["StyleRun"]["RunArray"]
    style = styles[0]["StyleSheet"]["StyleSheetData"]
    return layer, style


def image(doc):
    return doc._record.image_data.get_data(doc._record.header)[:3]


checks, samples = {}, 0
for row in rows:
    file, ppi, mode = row["file"], row["ppi"], row["mode"]
    src = PSDImage.open(root / "original" / file)
    doc = PSDImage.open(root / "input" / file)
    assert (
        src._record.header.version
        == doc._record.header.version
        == (2 if file.endswith("psb") else 1)
    )
    prior, start = info(src)
    title, style = info(doc)
    assert prior.bbox == (0, 0, 0, 0) and prior.text == "EDIT"
    assert ("FontSize" in start) == (mode == "control")
    assert ("Font" in start) == (mode != "noface")
    assert title.text == ("NEXT" if mode == "edited" else "EDIT")
    assert title.transform == prior.transform == (1, 0, 0, 1, 18, 82)
    assert title.width > 0 and title.height > 0
    assert any(min(p) < 200 for p in image(doc))
    if mode != "edited":
        assert style == start
    if mode in ("control", "edited"):
        assert abs(float(style["FontSize"]) - ppi / 6) < 0.00001, file
    if host:
        changed = PSDImage.open(root / "returned" / (Path(file).stem + ".psd"))
        layer, adobe = info(changed)
        assert layer.text == ("DONE" if mode == "edited" else "NEXT"), file
        assert abs(float(adobe["FontSize"]) - ppi / 6) < 0.00002, file
        assert changed.has_preview() and layer.width > 0 and layer.height > 0
    if mode in ("control", "inferred"):
        ref = checks.setdefault(ppi, {})
        ref[mode] = [image(doc)]
        if host:
            ref[mode].append(image(changed))
for ppi, pairs in checks.items():
    assert pairs["control"] == pairs["inferred"], ppi
    samples += sum(len(p) for group in pairs["control"] for p in group)
assert len(checks) == 7
print(
    len(rows),
    "type cases,",
    len(checks),
    "paired resolutions,",
    samples,
    "matching RGB components, Photoshop edits:",
    host,
)
