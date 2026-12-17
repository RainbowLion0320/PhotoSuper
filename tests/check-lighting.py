"""Compare editable style parameters and native composite samples on three saves."""

import json
import sys
from pathlib import Path

import numpy as np
from tone_check import PSDImage, Errors, measure

KEYS = {
    "innerGlow": b"IrGl",
    "outerGlow": b"OrGl",
    "stroke": b"FrFX",
    "gradientOverlay": b"GrFl",
}
METHODS = {
    "classic": b"Gcls",
    "linear": b"Lnr ",
    "perceptual": b"Perc",
    "smooth": b"Smoo",
}
POSITIONS = {"inside": b"InsF", "center": b"CtrF", "outside": b"OutF"}


def inspect(path, row, native=False):
    d = PSDImage.open(path)
    assert d.size == (row["w"], row["h"]) and d.depth == row["depth"], path
    assert len(d) == 2 and d[-1].name == "Light" and d[-1].visible, path
    assert d.version == (2 if path.suffix == ".psb" else 1), path
    tags = d[-1].tagged_blocks
    fx = next(tags.get_data(k) for k in (b"lfx2", b"lmfx", b"lfxs") if tags.get_data(k))
    key = KEYS[row["kind"]]
    effect = fx.get(key)
    if effect is None:
        values = fx[b"frameFXMulti" if key == b"FrFX" else b"gradientFillMulti"]
        active = [v for v in values if v[b"enab"]]
        assert len(active) == 1, path
        effect = active[0]
    assert effect[b"enab"] and effect.get(b"present", True), path
    assert (
        abs(float(effect[b"Opct"]) - (62 if native else row["opacity"] * 100)) < 0.001
    ), path
    if "size" in row:
        assert (
            abs(float(effect[b"Sz  " if key == b"FrFX" else b"blur"]) - row["size"])
            < 0.001
        ), path
    else:
        assert abs(float(effect[b"Angl"]) - row.get("angle", 0)) < 0.001, path
    if "position" in row:
        assert effect[b"Styl"].enum == POSITIONS[row["position"]], path
    if "range" in row:
        assert abs(float(effect[b"Inpr"]) - row["range"] * 100) < 0.001, path
    stops = []
    if "colors" in row:
        gradient = effect[b"Grad"]
        method = effect.get(b"gradientsInterpolationMethod") or effect.get(b"gs99")
        assert method.enum == METHODS[row.get("method", "classic")], (path, method.enum)
        assert (
            len(gradient[b"Clrs"]) == row["colors"]
            and len(gradient[b"Trns"]) == row["stops"]
        ), path
        for s in gradient[b"Clrs"]:
            stops.append(
                (
                    int(s[b"Lctn"]),
                    int(s[b"Mdpn"]),
                    *[round(float(s[b"Clr "][k])) for k in (b"Rd  ", b"Grn ", b"Bl  ")],
                )
            )
        for s in gradient[b"Trns"]:
            stops.append(
                (int(s[b"Lctn"]), int(s[b"Mdpn"]), round(float(s[b"Opct"]) * 2.55))
            )
    raw = d._record.image_data.get_data(d._record.header)
    rgb = np.frombuffer(b"".join(raw[:3]), {8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
    assert len(rgb) == 3 * d.width * d.height and np.isfinite(rgb).all(), path
    return stops, rgb


def check(root):
    stats = Errors()
    first = json.loads((root / "input" / "cases.json").read_text())
    edits = json.loads((root / "edited" / "input" / "cases.json").read_text())
    assert len(first) == len(edits) > 0
    count = 0
    for row, edit in zip(first, edits, strict=True):
        name = row["file"]
        assert name == edit["file"]
        result = Path(name).with_suffix(".psd").name
        expected, native = inspect(root / "native" / result, row, True)
        count += len(expected)
        for parent, case in [(root, row), (root / "edited", edit)]:
            before, a = inspect(parent / "input" / name, case)
            after, b = inspect(parent / "returned" / result, case)
            assert expected == before == after, (name, expected, before, after)
            if parent == root:
                assert not np.array_equal(b, native), name
            delta = measure(a, b, row["depth"])
            stats.add(row, delta, 4)
            assert delta.mean() < 0.2, (name, delta.mean())
    summary = dict(
        files=len(first),
        psb=sum(r["file"].endswith(".psb") for r in first),
        stops=count,
        errors=stats.result(),
    )
    (root / "verified.json").write_text(
        json.dumps(summary, indent=2) + "\n", encoding="utf8"
    )
    print(json.dumps(summary))


if __name__ == "__main__":
    check(Path(sys.argv[1]))
