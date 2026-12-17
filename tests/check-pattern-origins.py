"""Verify explicit vector and stroke anchors through native recomposition."""

import argparse
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def inspect(path, case, moved, scaled):
    d = PSDImage.open(path)
    depth = case["depth"]
    assert d.depth == depth and len(d) == 25 and d.size == (576, 288)
    role = case["type"]
    ids = set()
    for i, row in enumerate(case["layers"]):
        l = d[i + 1]
        assert l.name == "Tile " + str(i)
        tags = l.tagged_blocks
        if role == "stroke":
            content = tags.get_data(b"vstk")[b"strokeStyleContent"]
        else:
            content = tags.get_data(b"PtFl" if role == "masked" else b"vscg")
        ids.add(content[b"Ptrn"][b"Idnt"].value.rstrip("\0"))
        assert bool(content.get(b"Algn", True)) == row["linked"]
        phase = content.get(b"phase", {})
        multiplier = 0.5 if scaled and row["linked"] else 1
        np.testing.assert_allclose(
            [
                float(phase.get(b"Hrzn", 0)),
                float(phase.get(b"Vrtc", 0)),
                float(content.get(b"Angl", 0)),
                float(content.get(b"Scl ", 100)) / 100,
            ],
            [
                row["ox"] * multiplier,
                row["oy"] * multiplier,
                row["angle"],
                row["scale"] * multiplier,
            ],
            atol=1e-6,
        )
        x, y = (0, 0) if role == "masked" else (row["x"] + 11, row["y"] + 9)
        if moved or scaled:
            extra = int(moved and i < 6 and role != "masked")
            x += 3 + extra
            y += 4 + extra
        ref = tags.get_data(b"fxrp") or [0, 0]
        np.testing.assert_allclose(ref, [x, y], atol=1e-5, err_msg=f"{path} {l.name}")
    assert len(ids) == 1
    data = d._record.image_data.get_data(d._record.header)
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[depth]
    return np.frombuffer(b"".join(data[:3]), dtype).astype("f8").reshape(
        3, d.height, d.width
    ) * (255 / {8: 255, 16: 65535, 32: 1}[depth])


def check(folder, host, moved=False, scaled=False):
    rows = json.loads((folder / "input/cases.json").read_text())
    assert len(rows) == (6 if scaled else 9)
    for case in rows:
        name = case["file"]
        a = inspect(folder / "input" / name, case, moved, scaled)
        if host:
            b = inspect(folder / "returned" / name, case, moved, scaled)
            h = abs(a - b)
            print(name, round(h.mean(), 6), round(h.max(), 5))
            limit = {8: 2, 16: 0.05, 32: 0.001}[case["depth"]]
            assert h.max() <= limit and h.mean() < 0.01, name


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--host", action="store_true")
    parser.add_argument("--edit", action="store_true")
    parser.add_argument("--scale", action="store_true")
    args = parser.parse_args()
    check(args.root, args.host)
    if args.edit:
        check(args.root / "edited", args.host, moved=True)
    if args.scale:
        check(args.root / "scaled", args.host, scaled=True)
