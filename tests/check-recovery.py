"""Verify browser.recovery.js outputs with a separate layered decoder."""
from pathlib import Path
from psd_tools import PSDImage

if not __debug__:
    raise RuntimeError("Enable assertions")
root = Path("output/playwright")
manual = root / "recovery-manual.psd"
save = root / "recovery-save.psd"
assert manual.read_bytes() == save.read_bytes(), "snapshot differs from normal save"
a = PSDImage.open(save)
b = PSDImage.open(root / "recovery-restored.psd")
names = lambda doc: [(layer.name, layer.kind) for layer in doc.descendants()]
assert a.size == b.size and a.depth == b.depth and a.color_mode == b.color_mode
assert len(b) == len(a) + 2
assert names(a) == names(b)[:-2]
assert all(layer.kind == "pixel" for layer in list(b)[-2:])
for x, y in zip(a.descendants(), b.descendants()):
    assert [(p.compression, p.data) for p in x._channels] == [(p.compression, p.data) for p in y._channels]
    if x.kind == "type":
        assert x.text == y.text
assert a._record.image_data.data == b._record.image_data.data
print("Exact manual save, restored two edits, retained original layer colors, text and composite.")
