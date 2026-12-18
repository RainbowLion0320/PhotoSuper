"""Compare each rendered sample and each edited adjustment field after a native save."""

from pathlib import Path
import logging
import sys
import json
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
import numpy as np

TYPES.pop(1074, None)
logging.disable(logging.WARNING)
root = Path(sys.argv[1])
items = json.loads((root / "input" / "cases.json").read_text())
families = [
    "reds",
    "yellows",
    "greens",
    "cyans",
    "blues",
    "magentas",
    "whites",
    "neutrals",
    "blacks",
]
hsl = ["hue", "saturation", "lightness"]


def load(path, item):
    d = PSDImage.open(path)
    assert d.depth == item["depth"] and d.color_mode.name == item["mode"], (
        path,
        d.depth,
        d.color_mode,
    )
    assert len(d) == 2 and d[1].name == "Target", path
    kind = "selectivecolor" if item["kind"] == "selective color" else "huesaturation"
    assert d[1].kind == kind, (path, d[1].kind)
    params = d[1]._data
    for key, value in item["settings"].items():
        if key == "mode":
            actual = "absolute" if params.method == 1 else "relative"
        elif key == "colorize":
            actual = bool(params.enable)
        else:
            group, field = key.split(".")
            if kind == "selectivecolor":
                actual = params.data[families.index(group) + 1]["cmyk".index(field)]
            elif group in ["colorization", "master"]:
                actual = getattr(params, group)[hsl.index(field)]
                if field == "hue":
                    actual %= 360
                    value %= 360
            else:
                span, change = params.items[families.index(group)]
                actual = (
                    span["abcd".index(field)]
                    if field in "abcd"
                    else change[hsl.index(field)]
                )
                if field == "hue":
                    value %= 360
                    actual %= 360
        assert actual == value, (path, key, actual, value)
    planes = d._record.image_data.get_data(d._record.header)
    count = 4 if item["mode"] == "CMYK" else 3
    assert len(planes) >= count
    image = np.stack(
        [
            np.frombuffer(data, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
            for data in planes[:count]
        ]
    ).astype(float)
    assert np.isfinite(image).all() and image.shape == (count, d.width * d.height)
    return image * {8: 1, 16: 1 / 257, 32: 255}[d.depth]


report = []
assert len(items) == 163 and len(set(i["file"] for i in items)) == 163
for item in items:
    file = item["file"]
    x = load(root / "input" / file, item)
    y = load(root / "returned" / (Path(file).stem + ".psd"), item)
    e = np.abs(x - y)
    peak = float(e.max())
    mae = float(e.mean())
    report.append(
        dict(
            file=file,
            depth=item["depth"],
            mode=item["mode"],
            fields=len(item["settings"]),
            samples=int(e.size),
            peak=peak,
            mae=mae,
        )
    )
    assert peak <= {8: 0, 16: 0.5, 32: 0.05}[item["depth"]], (file, peak, mae)
    assert mae <= 0.015, (file, mae)
(root / "verified.json").write_text(json.dumps(report, indent=2))
for depth in [8, 16, 32]:
    rows = [r for r in report if r["depth"] == depth]
    print(
        depth,
        len(rows),
        sum(r["samples"] for r in rows),
        sum(r["fields"] for r in rows),
        max(r["peak"] for r in rows),
        max(r["mae"] for r in rows),
    )
