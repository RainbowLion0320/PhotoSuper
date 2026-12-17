"""Independent readback of the fixed browser edit sequence, using psd-tools."""
from pathlib import Path
from PIL import Image, ImageChops
from psd_tools import PSDImage

out = Path("output/playwright")
doc = PSDImage.open(out / "ui-test.psd")
layers = list(doc.descendants())
assert doc.size == (1536, 1024)
assert len(layers) == 10
assert [layer.text for layer in layers if layer.kind == "type"][-1] == "Cortina"
assert [l.layer_id for l in layers[-4:]] == [7, 10, 8, 9]
assert layers[-1].kind == "curves"
assert layers[-3].kind == "pixel" and layers[-3].has_mask()
assert layers[-3].mask.topil().getextrema() == (0, 255)
with Image.open(out / "ui-test.png") as exported:
    merged = doc.topil().convert("RGBA")
    assert exported.size == merged.size
    diff = ImageChops.difference(merged, exported.convert("RGBA"))
    assert diff.getextrema() == ((0, 0),) * 4
print("psd-tools verified 10 layers, live text, curves and mask. PNG matches all merged RGBA pixels.")
