"""Read the raw planes of Photoshop's saved overlays and frames independently."""
import hashlib
import json
from pathlib import Path
import sys

from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len({row["file"] for row in cases}) == 15
digest = hashlib.sha256()
total = 0


def read(directory, row):
    path = root / directory / row["file"]
    d = PSDImage.open(path)
    assert d.size == (row["width"], row["height"]) and d.depth == 8, path
    assert d.channels == 3 and len(d) == 2 and d[-1].visible, path
    kind = "Stroke" if row["file"].startswith("frame-") else "GradientOverlay"
    assert [type(f).__name__ for f in d[-1].effects if f.enabled] == [kind], path
    planes = b"".join(d._record.image_data.get_data(d._record.header))
    assert len(planes) == d.width * d.height * 3
    return planes


for row in cases:
    expected = read("returned", row)
    assert read("input", row) == expected, row["file"]
    digest.update(row["file"].encode("ascii"))
    digest.update(expected)
    total += len(expected)

assert digest.hexdigest() == "a95411227ec2094e58a6f86063fe126e8187888b66fe8edb62831fb0c96c5d4f"
print(len(cases), "editable effects,", total, "identical Photoshop RGB values")
