"""Check image-space path geometry through two native text edits."""

import json
import sys
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def map_points(coords, matrix):
    a, b, c, d, tx, ty = map(float, matrix)
    return coords @ np.array([[a, b], [c, d]]) + [tx, ty]


def applied_path(doc, layer):
    root = doc.tagged_blocks.get_data(b"Txt2")
    index = int(layer._data.text_data[b"TextIndex"])
    assert 0 <= index < len(root["1"]["1"])
    frame = int(root["1"]["1"][index]["1"]["0"][0]["0"])
    path = root["0"]["8"]["0"][frame]["0"]
    data = path["2"]
    assert int(data["0"]) == 2
    points = np.asarray(list(path["1"]["0"]), dtype=float).reshape(-1, 2)
    matrix = data.get("2", [1, 0, 0, 1, 0, 0])
    absolute = map_points(map_points(points, matrix), layer.transform)
    return points, absolute, data


def verify(root):
    items = json.loads((root / "expected.json").read_text(encoding="utf8"))
    assert len(items) == 11
    stages = {"initial": "", "adobe": " P", "edited": " S", "returned": " S P"}
    result = []
    for item in items:
        for folder, additional in stages.items():
            file = root / folder / item["name"]
            doc = PSDImage.open(file)
            layer = doc[-1]
            assert layer.text == "Arc in motion" + additional, file
            points, absolute, data = applied_path(doc, layer)
            assert np.array_equal(points.ravel(), item["points"]), file
            assert np.allclose(
                [float(v) for v in data["6"]], [item["start"], item["end"]], atol=1e-5
            ), file
            assert bool(data["11"].get("0", False)) == item["reverse"], file
            error = abs(absolute.ravel() - item["expected"])
            assert error.max() < 0.0001, (file, error.max())
            result.append(
                dict(
                    stage=folder,
                    file=file.name,
                    coordinates=error.size,
                    peak=float(error.max()),
                )
            )
    (root / "report.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf8"
    )
    print(
        len(result),
        "PSD files",
        sum(row["coordinates"] for row in result),
        "coordinates, peak",
        max(row["peak"] for row in result),
        "px",
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
