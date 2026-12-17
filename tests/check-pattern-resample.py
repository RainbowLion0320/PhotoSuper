"""Independent native pattern, reference and merged-pixel checks."""

import json
import sys
from pathlib import Path
import numpy as np
from tone_check import PSDImage, measure, Errors


def read(path, row):
    d = PSDImage.open(path)
    assert d.size == (153, 129) and d.depth == row["depth"], path
    assert len(d) == (2 if row["standalone"] else 3), path
    assert d[-1].name == "Target", path
    b = d._record.layer_and_mask_information.tagged_blocks
    entries = {
        p.pattern_id: p
        for k in (b"Patt", b"Pat2", b"Pat3")
        for p in (b.get_data(k) or [])
    }
    tags = d[-1].tagged_blocks
    if row["target"] == "fill":
        ref = tags.get_data(b"PtFl")
    else:
        fx = next(
            tags.get_data(k) for k in (b"lfx2", b"lfxs", b"lmfx") if tags.get_data(k)
        )
        ref = fx[b"patternFill" if row["target"] == "overlay" else b"FrFX"]
    assert ref[b"Ptrn"][b"Idnt"].value.rstrip(chr(0)) == row["variant"], path
    assert abs(float(ref[b"Scl "]) - 100 * row["scale"]) < 0.0001, path
    assert [float(ref[b"phase"][k]) for k in (b"Hrzn", b"Vrtc")] == [5, -2], path
    if not row["standalone"]:
        assert d[1].name == "Sibling"
        original = d[1].tagged_blocks.get_data(b"PtFl")
        assert original[b"Ptrn"][b"Idnt"].value.rstrip(chr(0)) == row["original"]
        assert int(original[b"Scl "]) == [81, 67, 33, 18, 9][row["i"]], path
    pixels = np.frombuffer(
        b"".join(d._record.image_data.get_data(d._record.header)[:3]),
        dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth],
    )
    assert np.isfinite(pixels).all()
    return entries, pixels


def planes(pattern, depth):
    h, w = pattern.point
    channels = [c for c in pattern.data.channels if c.is_written]
    assert len(channels) == 4 and all(c.pixel_depth == depth for c in channels)
    return np.stack(
        [
            np.frombuffer(c.get_data(), {8: "u1", 16: ">u2", 32: ">f4"}[depth])
            .astype(float)
            .reshape(h, w)
            for c in channels
        ],
        axis=-1,
    )


def reduce(a, depth, steps):
    for _ in range(steps):
        h, w, _ = a.shape
        x, y = (
            np.arange(0, w * (1 + w % 2), 2) % w,
            np.arange(0, h * (1 + h % 2), 2) % h,
        )
        a = (
            sum(
                a[(y[:, None] + dy) % h, (x + dx) % w] for dx in (0, 1) for dy in (0, 1)
            )
            / 4
        )
        a = a.astype("f4").astype(float) if depth == 32 else np.floor(a + 0.5)
    return a


def compare(root, row, errors):
    name = Path(row["file"])
    a, x = read(root / "input" / name, row)
    b, y = read(root / "returned" / name.with_suffix(".psd"), row)
    source, new, depth = row["original"], row["variant"], row["depth"]
    assert source != new and new in a and new in b
    if not row["second"]:
        assert source in a, name
        wanted = reduce(planes(a[source], depth), depth, [1, 1, 2, 3, 4, 1][row["i"]])
        assert np.array_equal(wanted, planes(a[new], depth)), name
    if not row["standalone"]:
        assert source in a and source in b
    for k in b:
        assert np.array_equal(planes(a[k], depth), planes(b[k], depth)), name
    e = measure(x, y, depth)
    stroke = row["target"] == "stroke"
    limit = ({8: 1, 16: 1, 32: 3} if stroke else {8: 0, 16: 0.008, 32: 0.0002})[depth]
    errors.add(row, e, limit)
    assert e.mean() < (0.04 if stroke else 0.003), name
    return dict(
        file=str(name),
        mean=float(e.mean()),
        peak=float(e.max()),
        unusedRemoved=source in a and source not in b,
    )


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == len({r["file"] for r in rows}) == 54
    assert {(r["target"], r["depth"], r["i"]) for r in rows} == {
        (target, depth, i)
        for target in ("overlay", "fill", "stroke")
        for depth in (8, 16, 32)
        for i in range(6)
    }
    errors = Errors()
    details = [compare(root, r, errors) for r in rows]
    report = dict(
        files=len(rows),
        psb=sum(r["file"].endswith(".psb") for r in rows),
        unusedRemoved=sum(r["unusedRemoved"] for r in details),
        errors=errors.result(),
    )
    print(json.dumps(report))
    (root / "verified.json").write_text(
        json.dumps(dict(**report, details=details), indent=2) + "\n"
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1] if len(sys.argv) > 1 else "output/pattern-resample"))
