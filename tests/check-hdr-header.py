"""Independently inspect the Photoshop 32-bit toning section and reopen a native return."""
import json
import logging
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.getLogger("psd_tools").setLevel(logging.ERROR)
root = Path(sys.argv[1])
results = []
inputs = sorted((root / "input").glob("*.ps[bd]"))
assert len(inputs) == 24

def validate(path, depth):
    doc = PSDImage.open(path)
    assert doc.depth == depth
    block = doc._record.color_mode_data.value
    if depth == 32:
        assert block.startswith(b"hdrt") and b"hdra" in block
    else:
        assert not block
    header = doc._record.header
    merged = doc._record.image_data.get_data(header)
    assert len(merged) == header.channels
    for plane in merged:
        assert len(plane) == doc.width * doc.height * (depth // 8)
        if depth == 32:
            assert np.isfinite(np.frombuffer(plane, dtype=">f4")).all()
    for layer in doc.descendants():
        if layer.has_pixels():
            array = layer.numpy()
            assert array is not None and np.isfinite(array).all()
    return doc

for path in inputs:
    depth = 16 if "-lower" in path.name else 32
    d = validate(path, depth)
    back = validate(root / "returned" / (path.stem + ".psd"), depth)
    assert d.size == back.size and d.color_mode == back.color_mode
    assert len(back) == max(1, len(d)) + 1 and back[-1].name == "HDR header check"
    if d:
        assert [l.name for l in d] == [l.name for l in list(back)[:-1]]
    results.append({"file":path.name, "mode": d.color_mode.name, "depth":depth, "layers":len(d),
                    "returnedLayers":len(back), "toningBytes":len(d._record.color_mode_data.value)})
(root / "verified.json").write_text(json.dumps(results, indent=2), encoding="utf8")
print(f"{len(results)} layered/flat documents and {len(results)} native returns checked")
