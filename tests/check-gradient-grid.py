"""Read the PSD records and channel values without using the app's renderer."""

import sys
import logging
import json
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.WARNING)


methods = {
    "classic": b"Gcls",
    "perceptual": b"Perc",
    "linear": b"Lnr ",
    "smooth": b"Smoo",
}
styles = {
    "linear": b"Lnr ",
    "radial": b"Rdl ",
    "diamond": b"Dmnd",
    "angle": b"Angl",
    "reflected": b"Rflc",
}


def inspect(f, c):
    d = PSDImage.open(f)
    depth = c["depth"]
    count = c["count"]
    assert (d.depth, len(d)) == (depth, count + 1)
    assert d.size == (c["row"] * c["w"], ((count + c["row"] - 1) // c["row"]) * c["h"])
    stops = []
    for i in range(count):
        layer = d[i + 1]
        assert layer.name == "G" + str(i) and layer.has_mask(), (f, i)
        fill = layer.tagged_blocks.get_data(b"GdFl")
        assert fill[b"gradientsInterpolationMethod"].enum == methods[c["method"]], (
            f,
            i,
        )
        assert fill[b"Type"].enum == styles[c["style"]], (f, i)
        for k in [b"Clrs", b"Trns"]:
            pos = [int(v[b"Lctn"]) for v in fill[b"Grad"][k]]
            assert (
                len(pos) >= 2 and pos == sorted(pos) and 0 <= pos[0] <= pos[-1] <= 4096
            )
            stops.append(pos)
    z = d._record.image_data.get_data(d._record.header)
    return stops, (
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
    assert len({c["file"] for c in cases}) == len(cases) == 128
    assert sum(c["count"] for c in cases) == 5437
    for c in cases:
        f = c["file"]
        depth = c["depth"]
        stops, app = inspect(root / "input" / f, c)
        back, ps = inspect(root / "returned" / f, c)
        again, edited = inspect(root / "edited" / f, c)
        assert stops == back == again, f
        rebuilt = (
            np.fromfile(
                root / "rebuilt" / (f + ".rgba"),
                dtype={8: "u1", 16: "<u2", 32: "<f4"}[depth],
            )
            .reshape(ps.shape[0], ps.shape[1], 4)[:, :, :3]
            .astype(float)
            * {8: 1, 16: 1 / 257, 32: 255}[depth]
        )
        for stage, img in [
            ("outbound", app),
            ("recomposed", rebuilt),
            ("edited", edited),
        ]:
            e = abs(img - ps)
            y, x, channel = map(int, np.unravel_index(e.argmax(), e.shape))
            rows.append(
                dict(
                    **c,
                    stage=stage,
                    samples=e.size,
                    peak=float(e.max()),
                    mae=float(e.mean()),
                    over2=int((e > 2).sum()),
                    worst=dict(
                        layer="G" + str((y // c["h"]) * c["row"] + x // c["w"]),
                        x=x,
                        y=y,
                        channel=channel,
                    ),
                )
            )
    total = sum(r["samples"] for r in rows)
    summary = dict(
        documents=len(cases),
        gradients=sum(c["count"] for c in cases),
        comparisons=len(rows),
        samples=total,
        mae=sum(r["mae"] * r["samples"] for r in rows) / total,
        peak=max(r["peak"] for r in rows),
        over2=sum(r["over2"] for r in rows),
    )
    print(json.dumps(summary))
    (root / "measurements.json").write_text(
        json.dumps(dict(summary=summary, results=rows), indent=2), encoding="utf-8"
    )
    for r in rows:
        assert r["peak"] <= 2 and r["mae"] < 0.3, r
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, results=rows), indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    check(Path(sys.argv[1]))
