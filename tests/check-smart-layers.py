"""Verify actual Photoshop conversions separately from recomposing our output."""

import argparse
import json
from io import BytesIO
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
args = argparse.ArgumentParser(description=__doc__)
args.add_argument("root", type=Path)
args.add_argument(
    "--edited", action="store_true", help="Verify smart-layers-back.js copies too"
)
options = args.parse_args()
root = options.root
cases = json.loads((root / "cases.json").read_text(encoding="utf-8"))
assert len(cases) in (24, 25)
assert len({c["file"] for c in cases}) == len(cases)


def load(folder, case):
    name = case["name"] if folder in ("source", "reference") else case["file"]
    return PSDImage.open(root / folder / (name + ".psd"))


def pixels(doc):
    planes = doc._record.image_data.get_data(doc._record.header)
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    scale = {8: 1, 16: 257, 32: 1 / 255}[doc.depth]
    rgb = np.stack(
        [
            np.frombuffer(ch, dtype).astype(float).reshape(doc.height, doc.width)
            for ch in planes[:3]
        ],
        axis=-1,
    )
    assert np.isfinite(rgb).all()
    return rgb / scale


def compare(a, b):
    dif = np.abs(pixels(a) - pixels(b))
    return dict(
        samples=dif.size,
        mae=float(dif.mean()),
        maximum=float(dif.max()),
        affected=int((dif > 2).any(axis=-1).sum()),
    )


def title(doc):
    return next(
        (
            l
            for l in doc.descendants()
            if l.kind == "type" and l.name in ("Headline", "ALPINE")
        ),
        None,
    )


def quad(layer):
    p = layer.tagged_blocks.get_data(b"SoLd").data
    return np.array(
        [float(v) for v in p.get(b"nonAffineTransform", p[b"Trnf"])]
    ).reshape(4, 2)


def expect_transform(source, child, center):
    m = np.array(title(child).transform).reshape(3, 2)
    q = quad(source)
    if center:
        m[2] += np.rint(
            (q.max(axis=0) + q.min(axis=0) - [child.width, child.height]) / 2
        )
    else:
        m = m @ ((q[[1, 3]] - q[0]) / np.array([child.width, child.height])[:, None])
        m[2] += q[0]
    return m.ravel()


def mask_values(l):
    # Photoshop can pad a 16-bit group mask to the canvas on save. Test
    # all native values in page coordinates, including the default area.
    doc = l._psd
    x, y, r, b = l.mask.bbox
    i = [c.id for c in l._record.channel_info].index(-2)
    data = l._channels[i].get_data(r - x, b - y, doc.depth, doc.version)
    outside = l.mask.background_color * (257 if doc.depth == 16 else 1)
    a = np.full((doc.height, doc.width), outside, dtype=np.int32)
    a[y:b, x:r] = np.frombuffer(data, dtype=">u2" if doc.depth == 16 else "u1").reshape(
        b - y, r - x
    )
    return a


def verify(case):
    file = case["file"]
    src, our, adobe, back = [
        load(k, case) for k in ("source", "input", "recomposed", "returned")
    ]
    center = case["placement"] == "original"
    raw = src[-1].smart_object.data
    child = PSDImage.open(BytesIO(raw))
    row = {"file": file, "source": compare(src, our), "recomposed": compare(our, adobe)}
    target = our[-1]
    if center:
        reference = load("reference", case)
        other = reference[-1]
        assert (other.bbox, other.kind, other.blend_mode, other.opacity) == (
            target.bbox,
            target.kind,
            target.blend_mode,
            target.opacity,
        ), file
        if title(our):
            np.testing.assert_allclose(
                title(our).transform, title(reference).transform, rtol=0, atol=1e-5
            )
        row["native"] = compare(our, reference)
        assert row["native"]["mae"] < 0.06, (file, row["native"])
    if case.get("text"):
        expected = expect_transform(src[-1], child, center)
    last = load("edited", case) if options.edited else None
    for doc in [our, adobe, back] + ([last] if last is not None else []):
        assert doc.depth == case["depth"]
        assert not doc[-2].visible and doc[-2].kind == "smartobject", file
        assert doc[-2].smart_object.data == raw, file
        assert doc[-1].visible and doc[-1].kind == (
            "pixel" if case["name"] == "single" else "group"
        )
        if case["name"] in ("mask", "deep"):
            np.testing.assert_array_equal(mask_values(src[-1]), mask_values(doc[-1]))
            assert src[-1].mask.disabled == doc[-1].mask.disabled
        if case["name"] == "bleed":
            assert doc[-1].has_vector_mask() != center
        if case["name"] == "nested":
            l = next(l for l in doc[-1].descendants() if l.kind == "smartobject")
            f = l.tagged_blocks.get_data(b"SoLd").data[b"filterFX"][b"filterFXList"]
            assert (
                len(f) == 1
                and l.smart_object.data
                == next(
                    l for l in child.descendants() if l.kind == "smartobject"
                ).smart_object.data
            )
        if case.get("text"):
            changed = title(doc)
            value = (
                "SOUTH" if doc is last else ("NORTH" if doc is back else case["text"])
            )
            assert changed.text == value, file
            np.testing.assert_allclose(changed.transform, expected, rtol=0, atol=1e-5)
        elif doc is back:
            assert abs(doc[-1].opacity - 217) <= 1
        elif doc is last:
            assert doc[-1].opacity == 153
    if file == "browser":
        assert (
            row["recomposed"]["maximum"] <= 12 and row["recomposed"]["affected"] <= 64
        )
    else:
        assert row["recomposed"]["maximum"] <= 2, file
    return row


rows = [verify(c) for c in cases]
result = {"rows": rows, "titles": sum(bool(c.get("text")) for c in cases)}
if options.edited:
    result["edited"] = len(cases)
    print("edited", result["edited"], "titles", result["titles"])
for key in ("source", "recomposed", "native"):
    items = [row[key] for row in rows if key in row]
    samples = sum(v["samples"] for v in items)
    result[key] = dict(
        files=len(items),
        samples=samples,
        maximum=max(v["maximum"] for v in items),
        affected=sum(v["affected"] for v in items),
        mae=sum(v["mae"] * v["samples"] for v in items) / samples,
    )
    print(key, result[key])
(root / "verified.json").write_text(
    json.dumps(result, indent=2) + "\n", encoding="utf-8"
)
