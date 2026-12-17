"""Independent round-trip checks for mixed legacy, native and converted text."""

import json
import logging
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def map_points(points, matrix):
    a, b, c, d, x, y = map(float, matrix)
    return points @ np.array([[a, b], [c, d]]) + [x, y]


def check_doc(file, case, text, check_path):
    d = PSDImage.open(file)
    assert d.size == (352, 236) and d.depth == case["depth"]
    typed = [l for l in d if l.kind == "type"]
    assert len(typed) == 1 + int(case["other"]), file
    if case["other"]:
        assert typed[0].name == "Keep" and typed[0].text == "Second", file
    layer = typed[-1]
    assert layer.name == "TypeTarget" and layer.text == text, file
    t = layer._data.text_data
    root = d.tagged_blocks.get_data(b"Txt2")
    for frame in root["0"]["8"]["0"] if root else []:
        options = frame["0"]["2"].get("11", {})
        if "4" in options:
            assert int(options["4"]) in (-1, -2), (file, options)
    error = 0.0
    if check_path and case["optical"]:
        assert not t.get(b"oldText") and b"oldTextAge" not in t, file
        index = int(t[b"TextIndex"])
        assert root and 0 <= index < len(root["1"]["1"]), file
        modes = root["1"]["1"][index]["0"]["6"]["0"]
        assert len(modes) and all(int(r["0"]["0"]["6"]["11"]) == 2 for r in modes), file
    if check_path and case["points"]:
        assert not t.get(b"oldText") and b"oldTextAge" not in t, file
        index = int(t[b"TextIndex"])
        assert root and 0 <= index < len(root["1"]["1"]), file
        editor = root["1"]["1"][index]
        fi = int(editor["1"]["0"][0]["0"])
        frame = root["0"]["8"]["0"][fi]["0"]
        data = frame["2"]
        assert int(data["0"]) == 2, file
        assert np.allclose(list(data["6"]), [0, 2]), file
        pts = np.asarray(list(frame["1"]["0"]), float).reshape(-1, 2)
        assert np.array_equal(pts.ravel(), case["points"]), file
        position = map_points(
            map_points(pts, data.get("2", [1, 0, 0, 1, 0, 0])), layer._data.transform
        )
        error = float(abs(position.ravel() - case["page"]).max())
        assert error < 0.0001, (file, error)
    if not case["points"] and case["stem"].startswith("warp-"):
        assert layer._data.warp[b"warpStyle"].enum == b"warpArc", file
    if (
        case["legacy"]
        and (not (case["points"] or case["optical"]) or not check_path)
        and text != "Text"
    ):
        assert t.get(b"oldText") and t[b"oldTextAge"].enum == b"ate1", file
    raw = d._record.image_data.get_data(d._record.header)
    values = np.frombuffer(b"".join(raw[:3]), dtype="u1" if d.depth == 8 else ">u2")
    assert values.size == d.width * d.height * 3
    return values.astype(float) / (1 if d.depth == 8 else 257), error


def verify(root):
    cases = json.loads((root / "manifest.json").read_text(encoding="utf8"))
    assert len(cases) == 34 and len(set(row["file"] for row in cases)) == 34
    assert sum(x["optical"] and x["legacy"] for x in cases) == 8
    assert sum(x["attach"] and x["legacy"] for x in cases) == 8
    report = []
    for row in cases:
        name = row["file"]
        seed = row["stem"] + ".psd"
        check_doc(root / "initial" / seed, row, "Text", False)
        check_doc(root / "adobe" / seed, row, "Text P", False)
        saved, a = check_doc(root / "edited" / name, row, "Text S", True)
        opened, b = check_doc(
            root / "returned" / ("before-" + name), row, "Text S", True
        )
        _, c = check_doc(root / "returned" / name, row, "Text S P", True)
        diff = abs(saved - opened)
        report.append(
            dict(
                file=name,
                samples=diff.size,
                mae=float(diff.mean()),
                maximum=float(diff.max()),
                above2=int((diff > 2).sum()),
                pathError=max(a, b, c),
            )
        )
    (root / "verified.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(
        len(cases),
        "files",
        sum(r["samples"] for r in report),
        "samples, max",
        max(r["maximum"] for r in report),
        "above 2",
        sum(r["above2"] for r in report),
        "peak path error",
        max(r["pathError"] for r in report),
    )
    for r in report:
        assert r["maximum"] <= 2 and r["mae"] < 0.02, r


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
