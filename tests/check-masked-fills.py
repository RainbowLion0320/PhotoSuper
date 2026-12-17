"""Check native masks and the image rebuilt independently of Photoshop's merged cache."""

import sys
import logging
import json
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.WARNING)


def inspect(f, c):
    d = PSDImage.open(f)
    depth = c["depth"]
    assert d.size == (145, 112) and d.depth == depth and len(d) == 2
    l = d[1]
    tag = {"pattern": b"PtFl", "color": b"SoCo", "fixed": b"GdFl", "grad": b"GdFl"}[
        c["kind"]
    ]
    assert l.tagged_blocks.get_data(tag) is not None and l.name == "Paint"
    step = c["step"]
    assert l.has_mask() == (step != "clear")
    if step != "clear":
        assert l.mask.disabled == (step == "disable")
        assert l.mask.background_color == (255 if step == "negative" else 0)
    if f.parent.name == "input":
        expected = (
            (23, 35, 110, 91)
            if step == "normal"
            else (54, 22, 141, 78)
            if step == "move"
            else (0, 0, 145, 112)
        )
        assert (l.left, l.top, l.right, l.bottom) == expected, (f, l.bbox)
    z = d._record.image_data.get_data(d._record.header)
    return (
        np.stack(
            [
                np.frombuffer(v, dtype={8: "u1", 16: ">u2", 32: ">f4"}[depth]).reshape(
                    d.height, d.width
                )
                for v in z[:3]
            ],
            axis=2,
        ).astype(float)
        * {8: 1, 16: 1 / 257, 32: 255}[depth]
    )


def check(root):
    cases = json.loads((root / "input" / "cases.json").read_text())
    rows = []
    assert len({c["file"] for c in cases}) == len(cases) == 84
    for c in cases:
        f = c["file"]
        depth = c["depth"]
        app = inspect(root / "input" / f, c)
        ps = inspect(root / "returned" / f, c)
        rebuilt = (
            np.fromfile(
                root / "rebuilt" / (f + ".rgba"),
                dtype={8: "u1", 16: "<u2", 32: "<f4"}[depth],
            )
            .reshape(112, 145, 4)[:, :, :3]
            .astype(float)
            * {8: 1, 16: 1 / 257, 32: 255}[depth]
        )
        for stage, img in [("outbound", app), ("recomposed", rebuilt)]:
            e = abs(img - ps)
            rows.append(
                dict(
                    **c,
                    stage=stage,
                    samples=e.size,
                    peak=float(e.max()),
                    mae=float(e.mean()),
                )
            )
    summary = dict(
        documents=len(cases),
        comparisons=len(rows),
        samples=sum(r["samples"] for r in rows),
        mae=float(np.mean([r["mae"] for r in rows])),
        peak=max(r["peak"] for r in rows),
    )
    print(json.dumps(summary))
    for r in rows:
        assert r["peak"] <= 2 and r["mae"] < 0.1, r
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, results=rows), indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    check(Path(sys.argv[1]))
