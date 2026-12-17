"""Check Photoshop's Create Smart Object, our converted PSB and both save-back steps."""

import argparse
import json
import logging
from io import BytesIO
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def doc(root, k, n):
    return PSDImage.open(root / k / (n + ".psd"))


def inner(layer):
    assert layer.kind == "smartobject"
    return PSDImage.open(BytesIO(layer.smart_object.data))


def samples(raw, depth):
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[depth]
    a = np.frombuffer(raw, dtype).astype(np.float64)
    assert np.isfinite(a).all()
    return a


def colors(d):
    return {1: 1, 3: 3, 4: 4, 9: 3}[d.color_mode]


def pixels(d):
    raw = d._record.image_data.get_data(d._record.header)
    return np.stack([samples(ch, d.depth) for ch in raw[: colors(d)]], axis=-1)


def diff(a, b):
    assert (a.width, a.height, a.color_mode, a.depth) == (
        b.width,
        b.height,
        b.color_mode,
        b.depth,
    )
    scale = {8: 1, 16: 257, 32: 1 / 255}[a.depth]
    dif = np.abs(pixels(a) - pixels(b)) / scale
    return dict(
        samples=dif.size,
        mae=float(dif.mean()),
        maximum=float(dif.max()),
        affected=int((dif > 2).any(axis=-1).sum()),
    )


def shape(layer):
    return [
        [v.anchor, v.preceding, v.leaving]
        for path in layer.vector_mask.paths
        for v in path
    ]


def layer_data(l):
    d = l._psd
    ids = [c.id for c in l._record.channel_info]
    out = []
    for k in range(colors(d)):
        ch = l._channels[ids.index(k)]
        out.append(samples(ch.get_data(l.width, l.height, d.depth, d.version), d.depth))
    return np.stack(out, axis=-1)


def ink_bounds(l):
    # Photoshop can trim the compatibility raster to its ink on conversion.
    # Compare the actual nonzero bounds and the editable baseline separately.
    d = l._psd
    ids = [c.id for c in l._record.channel_info]
    data = l._channels[ids.index(-1)].get_data(l.width, l.height, d.depth, d.version)
    a = samples(data, d.depth).reshape(l.height, l.width)
    y, x = np.where(a > 0)
    return (
        l.left + x.min(),
        l.top + y.min(),
        l.left + x.max() + 1,
        l.top + y.max() + 1,
    )


def check_layer(l, v, n):
    assert (l.name, l.kind, l.opacity, l.visible, l.blend_mode, l.clipping) == (
        v.name,
        v.kind,
        v.opacity,
        v.visible,
        v.blend_mode,
        v.clipping,
    ), n
    if l.has_vector_mask():
        np.testing.assert_allclose(shape(l), shape(v), rtol=0, atol=2e-6)
    elif l.kind == "type":
        assert ink_bounds(l) == ink_bounds(v), n
    elif not l.is_group():
        assert l.bbox == v.bbox, (n, l.bbox, v.bbox)
    if l.has_mask() and l.mask.width and l.mask.height:
        assert l.mask.bbox == v.mask.bbox, n
        assert l.mask.disabled == v.mask.disabled, n
        np.testing.assert_array_equal(
            np.asarray(l.mask.topil()), np.asarray(v.mask.topil())
        )
    if l.kind == "type":
        assert l.text == v.text == "FIELD"
        np.testing.assert_allclose(l.transform, v.transform, atol=1e-5, rtol=0)


def verify(root, item, edited):
    n = item["name"]
    src, a, b, c, d = [
        doc(root, k, n)
        for k in ("source", "reference", "input", "recomposed", "returned")
    ]
    docs = [a, b, c, d]
    if edited:
        docs.append(doc(root, "edited", n))
    children = [inner(z[-1]) for z in docs]
    native, ours = children[:2]
    assert len(ours) == len(native) == item["count"], n
    assert (
        b[-1].smart_object.data
        == (root / "inner" / (n + ".psb")).read_bytes()
        == c[-1].smart_object.data
    ), n
    for z, h in zip(docs, children):
        t = z[-1]
        np.testing.assert_allclose(
            t.smart_object.transform_box, item["box"], rtol=0, atol=1e-5
        )
        assert (h.width, h.height, h.depth, h.color_mode, h.version) == (
            item["width"],
            item["height"],
            src.depth,
            src.color_mode,
            2,
        ), n
        ref = a[-1]
        assert (t.name, t.blend_mode, t.opacity, t.visible, t.clipping) == (
            ref.name,
            ref.blend_mode,
            ref.opacity,
            ref.visible,
            ref.clipping,
        ), n
    for l, v in zip(native.descendants(), ours.descendants(), strict=True):
        check_layer(l, v, n)
    count = 0
    if n.startswith(("gray", "lab", "rgb", "cmyk")):
        x = layer_data(src[-1])
        # Inside the newly separated PSB the unmodified native planes
        # must be identical, including CMYK black and out-of-gamut Lab.
        np.testing.assert_array_equal(x, layer_data(ours[-1]))
        count = x.size
        for nested in children:
            unit = 1 if nested.depth == 16 else 1e-6
            np.testing.assert_allclose(x, layer_data(nested[-1]), rtol=0, atol=unit)
    text = next((v for v in ours.descendants() if v.kind == "type"), None)
    if text is not None:
        assert b"Txt2" in ours._record.layer_and_mask_information.tagged_blocks
    for i, nested in enumerate(children[3:]):
        if text is not None:
            actual = next(l for l in nested.descendants() if l.kind == "type")
            assert actual.text == ("PINE", "HILL")[i], n
            np.testing.assert_allclose(
                actual.transform, text.transform, atol=1e-5, rtol=0
            )
        else:
            assert nested[-1].opacity == (163, 102)[i] and nested[-1].visible, n
    return dict(name=n, planes=count, native=diff(a, b), recomposed=diff(b, c))


def browser(path):
    d = PSDImage.open(path)
    target = next(l for l in d.descendants() if l.name == "Alpine")
    data = inner(target)
    assert target.smart_object.transform_box == (
        69.0,
        181.0,
        239.0,
        181.0,
        239.0,
        245.0,
        69.0,
        245.0,
    )
    assert (data.width, data.height, len(data)) == (170, 64, 1)
    assert data[0].kind == "type" and data[0].text == "Peak"
    print("Browser smart title verified")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("root", type=Path)
    args.add_argument("--edited", action="store_true")
    args.add_argument("--browser", type=Path)
    parsed = args.parse_args()
    root = parsed.root
    cases = json.loads((root / "cases.json").read_text(encoding="utf-8"))
    assert len(cases) == len({c["name"] for c in cases}) == 43
    rows = [verify(root, item, parsed.edited) for item in cases]
    info = dict(
        rows=rows, planes=sum(row["planes"] for row in rows), edited=parsed.edited
    )
    for key in ("native", "recomposed"):
        parts = [r[key] for r in rows]
        count = sum(p["samples"] for p in parts)
        info[key] = dict(
            files=len(rows),
            samples=count,
            mae=sum(p["mae"] * p["samples"] for p in parts) / count,
            maximum=max(p["maximum"] for p in parts),
            affected=sum(p["affected"] for p in parts),
        )
        print(key, info[key])
        for row in rows:
            if key == "native" and row["name"] in ("text", "two", "grouptext"):
                assert row[key]["mae"] <= 0.1 and row[key]["affected"] <= 250, row
            else:
                assert row[key]["maximum"] <= 2, row
    print("Native components checked", info["planes"])
    if parsed.browser:
        browser(parsed.browser)
    (root / "verified.json").write_text(
        json.dumps(info, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
