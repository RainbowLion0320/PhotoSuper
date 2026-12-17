"""Read native PSD/PSB layers and all merged process, alpha and spot planes.
Run after adjustment-handoff.js and photoshop-reopen.jsx. A retained type is
not proof of identical parameters. Report layered render errors separately.
"""

from pathlib import Path
import logging
import json
import sys
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)


def comp(path, row):
    d = PSDImage.open(path)
    assert (
        d.color_mode.name.lower() == row["mode"].lower() and d.depth == row["depth"]
    ), path
    raw = d._record.image_data.get_data(d._record.header)
    vals = (
        np.frombuffer(b"".join(raw), dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
        .astype(float)
        .reshape(-1, d.height, d.width)
    )
    assert np.isfinite(vals).all()
    return d, vals * {8: 1, 16: (1 / 257), 32: 255}[d.depth]


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    report = []
    checked = lost = appearance = 0
    stats = {}
    for row in rows:
        f = row["file"]
        d, x = comp(root / "input" / f, row)
        e, y = comp(root / "returned" / f, row)
        assert len(d) == len(e) == 2 and d[0].kind == e[0].kind == "pixel", f
        if not row.get("alpha"):
            checked += 1
            assert d[1].kind != "pixel"
            if row.get("risk"):
                lost += 1
                assert (
                    row["risk"] == "emptyAdjustment"
                    and e[1].kind == "pixel"
                    and e[1].size == (0, 0)
                ), f
            else:
                assert d[1].kind == e[1].kind, (f, d[1].kind, e[1].kind)
            err = abs(y - x)
            report.append(
                {
                    **row,
                    "host": e[1].kind,
                    "mean": float(err.mean()),
                    "peak": float(err.max()),
                    "above2": int((err > 2).sum()),
                }
            )
        if "appearance" not in row:
            continue
        appearance += 1
        name = row["appearance"]
        flat, a = comp(root / "input" / name, row)
        returned, b = comp(root / "returned" / Path(name).with_suffix(".psd"), row)
        assert len(flat) <= 1 and len(returned) <= 1, name
        assert np.array_equal(x, a), name
        assert a.shape == b.shape, name
        if row.get("alpha"):
            assert len(flat) == len(returned) == 1
            assert flat[0].kind == returned[0].kind == "pixel"
            expected = ["Selection"] if d.depth == 32 else ["Selection", "Spot blue"]
            assert len(a) == 4 + len(expected)
            for doc in [flat, returned]:
                names = doc.image_resources.get_data(1045)
                assert [
                    k.rstrip("\x00") for k in names[-len(expected) :]
                ] == expected, name
            assert a[3].min() == 0 and 145 < a[3].max() < 175
            if d.depth == 32:
                assert a[:3].max() > 255 and b[:3].max() > 255
        diff = abs(a - b)
        peak = float(diff.max())
        assert peak <= {8: 1, 16: 0.04, 32: 0.001}[d.depth], (name, peak)
        stat = stats.setdefault(
            d.depth, dict(files=0, maximum=0, absolute=0, samples=0)
        )
        stat["files"] += 1
        stat["samples"] += diff.size
        stat["maximum"] = max(peak, stat["maximum"])
        stat["absolute"] += float(diff.sum())
    assert (checked, lost, appearance) == (160, 49, 52)
    for stat in stats.values():
        stat["mean"] = stat.pop("absolute") / stat["samples"]
    summary = dict(
        checked=checked, emptied=lost, retained=checked - lost, appearance=stats
    )
    print(summary)
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, layers=report), indent=2)
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
