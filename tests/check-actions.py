"""Inspect the browser downloads after browser.actions.js with psd-tools."""
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile
from psd_tools import PSDImage

root = Path("output/playwright")
recording = json.loads((root / "recorded.json").read_text())
assert [s["operation"]["op"] for s in recording["steps"]] == ["duplicate", "transform"]
assert recording["steps"][0]["operation"]["id"] == "@active"
assert recording["steps"][1]["operation"]["ids"] == ["$1"]
original = PSDImage.open("validation/photoshop/cases/layers.psd")
changed = PSDImage.open(root / "action-other.psd")
old = list(original.descendants())
after = list(changed.descendants())
assert len(after) == len(old) + 1
for a, b in zip(old, after):
    assert (a.name, a.kind, a.opacity, a.bbox) == (b.name, b.kind, b.opacity, b.bbox)
    assert [c.data for c in a._channels] == [c.data for c in b._channels]
assert after[-1].name == "Probe 副本" and after[-1].opacity == old[-1].opacity
assert tuple(v+(10 if i % 2 == 0 else 0) for i, v in enumerate(old[-1].bbox)) == after[-1].bbox
assert after[-1].topil().tobytes() == old[-1].topil().tobytes()
proof = PSDImage.open(root / "action-title.psd")
assert proof[-1].text == "Coast"
with ZipFile(root / "actions.zip") as archive:
    report = json.loads(archive.read("report.json"))
    assert len(report["files"]) == 3
    assert archive.read("index.png").startswith(b"\x89PNG")
    for entry, expected in zip(report["files"], ["Alpine", "Frost", "Valley"], strict=True):
        data = archive.read(entry["name"])
        assert len(data) == entry["bytes"]
        doc = PSDImage.open(BytesIO(data))
        assert doc[-1].kind == "type" and doc[-1].text == expected
        assert len(list(doc.descendants())) == len(list(proof.descendants()))
        assert [c.data for c in doc[0]._channels] == [c.data for c in proof[0]._channels]
print("Verified one cross-document recording, editable title and three variable editions.")
