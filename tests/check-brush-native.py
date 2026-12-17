"""Check typed samples, straight color under erasure and off-canvas content."""

import argparse
import logging
import json
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def btread(f):
    d = PSDImage.open(f)
    n = {"RGB": 3, "LAB": 3, "CMYK": 4, "GRAYSCALE": 1}[d.color_mode.name]
    dt = {8: "u1", 16: ">u2", 32: ">f4"}[d.depth]
    maxs = {8: 255, 16: 65535, 32: 1}[d.depth]
    p = (
        np.frombuffer(b"".join(d._record.image_data.get_data(d._record.header)[:n]), dt)
        .astype(float)
        .reshape(n, d.height, d.width)
    )
    assert len(d) == 2 and d.size == (320, 160)
    l = d[1]
    assert l.name == "Canvas" and l.kind == "pixel"
    vals = {
        int(i.id): np.frombuffer(
            c.get_data(l.width, l.height, d.depth, d._psd.version), dt
        )
        .astype(float)
        .reshape(l.height, l.width)
        for i, c in zip(l._record.channel_info, l._channels)
    }
    vals.setdefault(-1, np.full((l.height, l.width), maxs))
    return d, p, np.stack([vals[i] for i in [*range(n), -1]]), maxs


def verify(base, host, again, browser):
    saved = {}
    report = []
    for folder in [base, base / "edited"] if again else [base]:
        rows = json.loads((folder / "input/cases.json").read_text())
        assert len(rows) == 8
        info = dict(files=len(rows), plates=0, merged=0, fixed=0, peak=0, layerPeak={})
        for row in rows:
            name = row["name"]
            second = folder != base
            assert row["second"] == second
            d, p, a, m = btread(folder / "input" / row["file"])
            assert d.depth == row["depth"] and d.color_mode.name == row["mode"].upper()
            assert d[1].bbox == ((-7, -5, 320, 160) if second else (0, 0, 320, 160))
            ref = np.array(row["channels"])

            def sample(x, y, alpha=1.0):
                color = a[:, y - d[1].top, x - d[1].left]
                np.testing.assert_array_equal(color[:-1], ref, err_msg=name)
                assert abs(color[-1] / m - alpha) <= (1e-6 if m == 1 else 1 / m), name

            if not second:
                sample(25, 32)
                sample(90, 32)
                sample(95, 80)
                sample(120, 32, 0.68)
            else:
                # Sample Colors uses the visible composite. Adobe can round
                # an opaque float composite by a few ulps without changing
                # the underlying layer. Verify both, without a tolerance.
                old, composite = saved[name]
                np.testing.assert_array_equal(composite[:, 32, 25], ref, err_msg=name)
                sample(220, 115)
                sample(238, 115, 0.5)
                # Negative layer coordinates must not clip the top and left edges.
                keep = np.ones((160, 320), bool)
                keep[110:131, 207:287] = False
                np.testing.assert_array_equal(
                    a[:, :160, :320][:, keep], old[:, keep], err_msg=name
                )
                info["fixed"] += len(a) * int(keep.sum())
            if host:
                e, q, b, _ = btread(folder / "returned" / (name + ".psd"))
                assert (
                    e[1].bbox == d[1].bbox
                    and e.depth == d.depth
                    and e.color_mode == d.color_mode
                )
                diff = abs(a - b).max()
                assert diff <= (1 if d.depth == 16 else 0), name
                peak = abs(p - q).max() * 255 / m
                assert peak < 0.02, name
                info["layerPeak"][d.depth] = max(
                    float(diff), info["layerPeak"].get(d.depth, 0)
                )
                info["peak"] = max(float(peak), info["peak"])
                info["plates"] += int(a.size)
                info["merged"] += int(p.size)
                saved[name] = b, q
            label = name.removeprefix("edge-tip-")
            if (
                browser
                and not second
                and label in ["cmyk16", "lab8", "rgb32", "grayscale16"]
            ):
                _, _, brush, _ = btread(base / ("paint-" + label + ".psd"))
                _, _, flat, _ = btread(base / ("flat-" + label + ".psd"))
                for x in (216, 246):
                    np.testing.assert_array_equal(brush[:-1, 57, x], ref, err_msg=label)
                assert abs(brush[-1, 57, 246] / m - 0.6) <= (
                    1e-6 if m == 1 else 1 / m
                ), label
                np.testing.assert_array_equal(
                    flat[:-1], np.broadcast_to(ref[:, None, None], flat[:-1].shape)
                )
                assert np.all(flat[-1] == m)
        print(info)
        report.append(info)
    if host:
        (base / "verified.json").write_text(json.dumps(report, indent=2) + "\n")
    if browser:
        print("Browser sample, restore, brush, eraser, background and fill passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--host", action="store_true")
    parser.add_argument("--edit", action="store_true")
    parser.add_argument("--browser", action="store_true")
    args = parser.parse_args()
    verify(args.root, args.host or args.edit, args.edit, args.browser)
