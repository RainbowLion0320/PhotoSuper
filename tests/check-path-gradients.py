"""Independent PSD inspection of vector gradients and their editable paths."""

import json
import logging
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def inspect(f, c):
    d = PSDImage.open(f)
    assert len(d) == len(c["items"]) + 1 and d.depth == c["depth"]
    paths = []
    for i, l in enumerate(list(d)[1:]):
        assert l.name == "V" + str(i) and len(l.vector_mask.paths) == 1, (f, i)
        path = l.vector_mask.paths[0]
        assert len(path) == 4 and path.is_closed()
        paths.append([[q.preceding, q.anchor, q.leaving] for q in path])
        get = l.tagged_blocks.get_data
        k = c["kind"]
        if k == "fill":
            g = get(b"vscg") or get(b"GdFl")
        elif k == "vector":
            stroke = get(b"vstk")
            assert (
                stroke[b"strokeEnabled"] and float(stroke[b"strokeStyleLineWidth"]) == 6
            )
            g = stroke[b"strokeStyleContent"]
        else:
            fx = get(b"lfx2") or get(b"lmfx")
            g = fx[b"GrFl" if k == "overlay" else b"FrFX"]
            assert g[b"enab"]
            if k == "stroke":
                assert float(g[b"Sz  "]) == 5
        assert g.get(b"Algn", True) and g[b"Type"].enum == b"Lnr "
        ofs = g.get(b"Ofst", {})
        values = [
            float(g.get(b"Angl", 0)),
            float(g.get(b"Scl ", 100)) / 100,
            float(ofs.get(b"Hrzn", 0)) / 100,
            float(ofs.get(b"Vrtc", 0)) / 100,
        ]
        assert np.allclose(values, c["config"], rtol=0, atol=1e-6), (f, i, values)
        for key in (b"Clrs", b"Trns"):
            assert [int(s[b"Lctn"]) for s in g[b"Grad"][key]] == [0, 4096]
    raw = d._record.image_data.get_data(d._record.header)
    a = np.stack(
        [
            np.frombuffer(b, dtype=">u2" if d.depth == 16 else "u1").reshape(
                d.height, d.width
            )
            for b in raw[:3]
        ],
        axis=2,
    )
    return np.asarray(paths) * [d.height, d.width], a.astype(float) / (
        257 if d.depth == 16 else 1
    )


def interior(c):
    # Exclude antialiased edges from paint geometry measurements. Full-frame
    # metrics below still include the outline, masks, corners and background.
    h, w, col = c["h"], c["w"], c["col"]
    y, x = np.mgrid[:h, :w]
    cells = []
    for left, top, width, height in c["items"]:
        u, v = x - left, y - top
        dx, dy = np.minimum(u, width - 1 - u), np.minimum(v, height - 1 - v)
        depth = np.minimum(dx, dy)
        if c["group"] == "rotated":
            mask = (abs(u - width * 0.5) <= 10) & (abs(v - height * 0.5) <= 8)
        elif c["kind"] == "vector":
            mask = (depth >= 1) & (depth <= 4)
        elif c["kind"] == "stroke":
            mask = (depth >= -4) & (depth <= -2) & (np.maximum(dx, dy) >= 1)
        else:
            mask = depth >= 1
        assert mask.sum() >= 160
        cells.append(mask)
    return np.block([cells[i : i + col] for i in range(0, len(cells), col)])


def measure(a):
    return dict(
        samples=a.size,
        peak=float(a.max()),
        mae=float(a.mean()),
        over2=int((a > 2).sum()),
    )


def summarize(rows, key):
    values = [r[key] for r in rows]
    n = sum(r["samples"] for r in values)
    return dict(
        samples=n,
        peak=max(r["peak"] for r in values),
        mae=sum(r["mae"] * r["samples"] for r in values) / n,
        over2=sum(r["over2"] for r in values),
    )


def check(root):
    cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf-8"))
    assert len({c["file"] for c in cases}) == len(cases) == 60
    assert sum(len(c["items"]) for c in cases) == 3270
    rows = []
    for c in cases:
        file = c["file"]
        source, a = inspect(root / "input" / file, c)
        reference, b = inspect(root / "returned" / file, c)
        edited, z = inspect(root / "edited" / file, c)
        displacement = float(
            max(abs(reference - source).max(), abs(reference - edited).max())
        )
        assert displacement < 0.0001, (file, displacement)
        raw = np.fromfile(
            root / "rebuilt" / (file + ".rgba"),
            dtype="<u2" if c["depth"] == 16 else "u1",
        )
        live = raw.reshape(b.shape[0], b.shape[1], 4)[:, :, :3].astype(float) / (
            257 if c["depth"] == 16 else 1
        )
        mask = interior(c)
        assert mask.shape == b.shape[:2]
        for stage, data in [("outbound", a), ("rebuilt", live), ("edited", z)]:
            delta = abs(data - b)
            rows.append(
                dict(
                    file=file,
                    stage=stage,
                    knots=displacement,
                    full=measure(delta),
                    inside=measure(delta[mask]),
                )
            )
    summary = dict(
        documents=len(cases),
        shapes=sum(len(c["items"]) for c in cases),
        comparisons=len(rows),
        displacement=max(r["knots"] for r in rows),
        full=summarize(rows, "full"),
        inside=summarize(rows, "inside"),
    )
    print(json.dumps(summary))
    report = json.dumps(dict(summary=summary, results=rows), indent=2)
    (root / "measurements.json").write_text(report, encoding="utf-8")
    for r in rows:
        # Curves have a separate AA pass. Constrain both the paint in the
        # middle of each ellipse and the complete image, including its rim.
        assert r["inside"]["peak"] <= 1, r
        assert r["full"]["peak"] <= 2, r
    (root / "verified.json").write_text(report, encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
