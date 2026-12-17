"""Read grdm records and channel planes after tests/photoshop-reopen.jsx."""

import hashlib
import json
import sys
from pathlib import Path


from tone_check import Errors, measure, pair, read_plates

METHODS = {
    "classic": b"Gcls",
    "linear": b"Lnr ",
    "perceptual": b"Perc",
    "smooth": b"Smoo",
}
COLOR = {"RGB": 0, "CMYK": 2, "Lab": 7, "Grayscale": 8}


def compare(root, row, errors):
    layers = []

    def check(layer, row):
        assert layer.kind == "gradientmap", row["file"]
        g = layer._data
        assert g.mode == 0 and g.method == METHODS[row["method"]]
        assert not g.is_dithered and g.is_reversed == row["reverse"]
        assert len(g.color_stops) == row["count"]
        assert all(s.mode == COLOR[row["mode"]] for s in g.color_stops)
        assert len(g.transparency_stops) == 2
        if row["label"] == "zero-opacity":
            assert all(s.opacity == 0 for s in g.transparency_stops)
            assert g.color_stops[1].location == 1270
            assert g.color_stops[1].midpoint == (39 if row.get("second") else 57)
            assert g.interpolation == 3031
        if row["label"] == "axis":
            assert g.color_stops[0].color == (7800, 4572, 56832, 0)
        if row["profileHash"]:
            data = layer._psd.image_resources.get_data(1039)
            assert hashlib.sha256(data).hexdigest() == row["profileHash"]
        layers.append(g)

    u, v = pair(root, row, check)
    a, b = layers
    if row.get("second"):
        original = root.parent / "returned" / Path(row["file"]).with_suffix(".psd")
        doc, _, base = read_plates(original, row)
        previous = doc[1]._data
        assert previous.is_reversed != a.is_reversed and previous.method == a.method
        assert len(previous.color_stops) == len(a.color_stops)
        for index, (old, new) in enumerate(zip(previous.color_stops, a.color_stops)):
            assert (
                old.color == new.color
                and old.location == new.location
                and old.mode == new.mode
            )
            assert new.midpoint == (39 if index == 1 else old.midpoint)
        assert [s.tobytes() for s in previous.transparency_stops] == [
            s.tobytes() for s in a.transparency_stops
        ]
        _, _, current = read_plates(root / "input" / row["file"], row)
        assert (base == current).all(), row["file"]
    # Photoshop can promote a v1 record to v3. Compare the actual settings.
    assert (a.name, a.interpolation) == (b.name, b.interpolation)
    assert [s.tobytes() for s in a.transparency_stops] == [
        s.tobytes() for s in b.transparency_stops
    ]
    color_error = 0
    for x, y in zip(a.color_stops, b.color_stops):
        assert (x.location, x.midpoint) == (y.location, y.midpoint)
        color_error = max(
            color_error, max(abs(i - j) for i, j in zip(x.color, y.color))
        )
        if row["mode"] == "CMYK":
            # grdm is inverted. Photoshop reads the stored word in whole
            # hundredths of a percent and writes the nearest word back.
            expected = tuple(
                ((v * 10000 // 65535) * 65535 + 5000) // 10000 for v in x.color
            )
            assert y.color == expected, (row["file"], x.color, y.color, expected)
    if row["mode"] != "CMYK":
        assert color_error <= (1 if row["mode"] == "RGB" else 0), row["file"]
    e = measure(u, v, row["depth"])
    if row["depth"] == 8:
        peak = 1
    elif row["mode"] == "CMYK":
        peak = {"classic": 0.05, "linear": 0.35, "perceptual": 0.65, "smooth": 0.45}[
            row["method"]
        ]
    else:
        peak = {"RGB": 0.16, "Lab": 0.10, "Grayscale": 0.05}[row["mode"]]
    assert e.mean() < 0.035, (row["file"], e.mean())
    errors.add(row, e, peak)
    return dict(
        file=row["file"],
        maxStopDelta=color_error,
        mean=float(e.mean()),
        peak=float(e.max()),
    )


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == len({r["file"] for r in rows})
    assert {(r["mode"], r["depth"]) for r in rows} == {
        (mode, d) for mode in COLOR for d in (8, 16)
    }
    for profile in {r["profile"] for r in rows if r["profile"] != "none"}:
        assert {(r["i"], r["depth"]) for r in rows if r["profile"] == profile} == {
            (i, d) for i in range(9) for d in (8, 16)
        }
    errors = Errors()
    details = [compare(root, r, errors) for r in rows]
    result = dict(
        cases=len(rows),
        psb=sum(r["file"].endswith(".psb") for r in rows),
        colorStops=sum(r["count"] for r in rows),
        errors=errors.result(),
    )
    print(json.dumps(result, indent=2))
    (root / "verified.json").write_text(
        json.dumps(dict(**result, details=details), indent=2) + "\n"
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1] if len(sys.argv) > 1 else "output/gradient-process"))
