"""Independent check of live polygon descriptors after a Photoshop resave."""
import json
import sys
from pathlib import Path

from psd_tools.constants import Tag

from tone_check import PSDImage


def origin(item, index):
    entries = item[b"keyDescriptorList"]
    assert len(entries) == 1
    values = entries[0]
    assert not values.get(b"keyShapeInvalidated", False)
    assert values[b"keyOriginType"] == 8
    assert values[b"keyOriginPolySides"] == (5 if index else 7)
    assert values[b"keyOriginPolyStarRatio"] == (45 if index else 100)
    assert values[b"keyOriginPolyPixelHSF"] == 1
    corners = values[b"keyOriginBoxCorners"]
    assert corners == values[b"keyOriginPolyPreviousTightBoxCorners"]
    return [
        (float(corners[key][b"Hrzn"]), float(corners[key][b"Vrtc"]))
        for key in [b"rectangleCornerA", b"rectangleCornerB", b"rectangleCornerC", b"rectangleCornerD"]
    ]


def inspect(path):
    doc = PSDImage.open(path)
    assert doc.version == (2 if path.suffix == ".psb" else 1)
    assert doc.size == (272, 180) and len(doc) == 3
    roots = doc.image_resources.get_data(3000)[b"keyRootDescriptorList"]
    assert len(roots) == 2
    for i, layer in enumerate(list(doc)[1:]):
        assert layer.name == ("star" if i else "polygon")
        assert len(layer.vector_mask.paths[0]) == (10 if i else 7)
        entry = layer.tagged_blocks.get_data(Tag.VECTOR_ORIGINATION_DATA)
        assert 2000 + i in doc.image_resources
        assert origin(entry, i) == origin(roots[i], i)
    return doc.depth


def check(root):
    files = json.loads((root / "input" / "cases.json").read_text())
    assert len(files) == len(set(files)) == 24
    for file in files:
        assert Path(file).name == file
        depth = inspect(root / "input" / file)
        assert depth == int(file.split("-")[2])
        assert depth == inspect((root / "returned" / file).with_suffix(".psd"))
    print(f"{len(files)} documents, 48 live shapes and 48 saved paths verified in both directions")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
