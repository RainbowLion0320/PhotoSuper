"""Compare editable Photo Filter records, raw plates, ICC resources and composites."""

import json
import sys
import struct
from hashlib import sha256
from pathlib import Path
import numpy as np
from tone_check import Errors, measure, read_plates

RGB = {
    "none",
    "srgb",
    "linear-srgb",
    "adobe-rgb",
    "display-p3",
    "prophoto-rgb",
    "rec709",
}


def tags(icc):
    result = {}
    n = struct.unpack_from(">I", icc, 128)[0]
    for i in range(n):
        k, start, size = struct.unpack_from(">4sII", icc, 132 + 12 * i)
        result[k] = icc[start : start + size]
    return result


def check_profile(before, after, row):
    name = row["file"]
    assert (sha256(before).hexdigest() if before else None) == row["profileHash"], name
    untagged_hdr = row["profile"] == "none" and row["depth"] == 32
    # Photoshop adds a linear working profile to an untagged HDR input.
    # Its returned tag must be preserved through PhotoSuper's second edit.
    assert bool(before) == (
        row["profile"] != "none" or (untagged_hdr and row["second"])
    ), name
    if before == after:
        return False
    # Photoshop rewrites non-linear input TRCs to linear when opening HDR.
    assert row["depth"] == 32 and after and not row["second"], name
    if not before:
        assert untagged_hdr, name
        target = tags(after)
        for c, xyz in zip(
            (b"r", b"g", b"b"),
            [(28576, 14581, 912), (25239, 46983, 6362), (9375, 3972, 46787)],
        ):
            assert (
                np.max(np.abs(np.frombuffer(target[c + b"XYZ"][8:20], ">i4") - xyz))
                <= 2
            ), name
            assert target[c + b"TRC"][:14] == bytes.fromhex(
                "6375727600000000000000010100"
            ), name
        return True
    assert before[16:24] == after[16:24] == b"RGB XYZ ", name
    left, right = tags(before), tags(after)
    for c in (b"r", b"g", b"b"):
        trc = right[c + b"TRC"]
        assert trc[:4] == b"curv" and (
            trc[8:12] == bytes(4) or trc[8:14] == bytes.fromhex("000000010100")
        ), name
        k = c + b"XYZ"
        a, b = [np.frombuffer(m[k][8:20], ">i4").astype(float) for m in (left, right)]
        assert np.max(np.abs(a - b)) <= 4, name
    return True


def photo(layer, row):
    name = row["file"]
    assert layer.kind == "photofilter" and layer.visible, name
    version, space, lightness, a, b, density, light = struct.unpack_from(
        ">HHhhh2xIB", layer._data.tobytes()
    )
    assert version == 2 and space == 7, name
    lab = [lightness, a, b]
    assert lab == row["lab"], (name, lab, row["lab"])
    assert density == round(row["density"] * 100) and light == int(
        row["preserveLuminosity"]
    ), name


def compare(root, row, errors):
    name = row["file"]
    a, u, x = read_plates(root / "input" / name, row)
    b, v, y = read_plates(root / "returned" / Path(name).with_suffix(".psd"), row)
    for item in (a, b):
        photo(item[1], row)
    assert np.array_equal(x, y), name
    if row["depth"] == 32 and row["profile"] == "none" and not row["second"]:
        assert (
            a.image_resources.get_data(1041) == 1
            and b.image_resources.get_data(1041) is None
        ), name
    profile_change = check_profile(
        a.image_resources.get_data(1039), b.image_resources.get_data(1039), row
    )
    depth = row["depth"]
    if row["mode"] == "CMYK" and row["preserveLuminosity"]:
        assert np.array_equal(u[3], x[3]) and np.array_equal(v[3], x[3]), name
    if row["mode"] == "Lab" and row["preserveLuminosity"]:
        assert np.array_equal(u[0], x[0]) and np.array_equal(v[0], x[0]), name
    if depth == 32 and row["i"] in (0, 1, 5):
        assert u.min() < 0 and v.min() < 0 and u.max() > 1 and v.max() > 1, name
    e = measure(u, v, depth)
    peak = {
        # Gamma 2.2 can amplify one XYZ working step in very dark shadows.
        8: (7 if row["mode"] == "CMYK" else 6)
        if row["preserveLuminosity"]
        else (3 if row["profile"] == "adobe-rgb" else 1),
        16: {
            "Lab": 0.2,
            "CMYK": 1.6,
            "RGB": 3 if row["profile"] == "adobe-rgb" else 0.65,
        }[row["mode"]],
        32: 0.002,
    }[depth]
    assert e.mean() < (0.0001 if depth == 32 else 0.02), (name, e.mean())
    errors.add(row, e, peak)
    return dict(
        file=name, mean=float(e.mean()), peak=float(e.max()), linearized=profile_change
    )


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == len({r["file"] for r in rows})
    assert {r["profile"] for r in rows if r["mode"] == "RGB"} == RGB
    groups = {(r["mode"], r["profile"]) for r in rows}
    assert ("Lab", "none") in groups
    for mode, profile in groups:
        assert {
            (r["depth"], r["i"])
            for r in rows
            if (r["mode"], r["profile"]) == (mode, profile)
        } == {
            (d, i)
            for d in ([8, 16, 32] if mode == "RGB" else [8, 16])
            for i in range(6)
        }
    errors = Errors()
    reports = [compare(root, r, errors) for r in rows]
    result = dict(
        cases=len(rows),
        psb=sum(r["file"].endswith(".psb") for r in rows),
        linearized=sum(r["linearized"] for r in reports),
        errors=errors.result(),
    )
    print(json.dumps(result))
    (root / "verified.json").write_text(
        json.dumps(dict(**result, details=reports), indent=2) + "\n"
    )


def preset_profile(before, after, name):
    if before == after:
        return False
    # The host may assign its working space when both ICC and the explicit
    # untagged flag were absent. Only accept sRGB on these synthetic swatches.
    assert before is None and after and after[16:24] == b"RGB XYZ ", name
    t = tags(after)
    for c, xyz in zip(
        (b"r", b"g", b"b"),
        [(28578, 14581, 912), (25241, 46981, 6362), (9376, 3972, 46799)],
    ):
        assert np.max(np.abs(np.frombuffer(t[c + b"XYZ"][8:20], ">i4") - xyz)) <= 4, (
            name
        )
        trc = t[c + b"TRC"]
        assert trc[:4] == b"curv", name
        n = int.from_bytes(trc[8:12], "big")
        assert 256 <= n <= 65536, name
        q = np.linspace(0, 1, n)
        expected = np.where(q <= 0.04045, q / 12.92, ((q + 0.055) / 1.055) ** 2.4)
        assert (
            np.max(
                np.abs(np.frombuffer(trc[12 : 12 + 2 * n], ">u2") - 65535 * expected)
            )
            <= 2
        ), name
    return True


def verify_presets(root):
    assigned = 0
    rows = json.loads((root / "input/cases.json").read_text())
    names = {r["file"] for r in rows}
    required = {f"preset-{i}.psd" for i in range(19)}
    assert len(names) == len(rows) and names in (
        required,
        required | {"preset-neutral.psd", "preset-edit.psd"},
    )
    errors = Errors()
    for row in rows:
        name = row["file"]
        a, u, x = read_plates(root / "input" / name, row)
        b, v, y = read_plates(root / "expected" / name, row)
        c, w, z = read_plates(root / "returned" / name, row)
        photo(a[1], dict(row, **row["original"]))
        for d in (b, c):
            photo(d[1], dict(row, **row["expected"]))
        profile = a.image_resources.get_data(1039)
        assert profile == b.image_resources.get_data(1039), name
        assigned += preset_profile(profile, c.image_resources.get_data(1039), name)
        assert np.array_equal(x, y) and np.array_equal(y, z), name
        assert not np.array_equal(u, w), name
        e = measure(v, w, row["depth"])
        assert e.mean() < 0.025, (name, e.mean())
        errors.add(row, e, 6 if row["depth"] == 8 else 0.75)
    result = dict(cases=len(rows), assignedSRGB=assigned, errors=errors.result())
    print(json.dumps(result))
    (root / "verified.json").write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    if sys.argv[2:] == ["--presets"]:
        verify_presets(Path(sys.argv[1]))
    else:
        verify(Path(sys.argv[1] if len(sys.argv) > 1 else "output/photo-filter"))
