"""Independent FEid, embedded PSB, mask and composite comparison including finite HDR samples."""

import hashlib
import json
import logging
import sys
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.compression import decompress
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
items = json.loads((root / "input/cases.json").read_text(encoding="utf8"))
assert len(items) == 33
report = []
dtype = {8: "u1", 16: ">u2", 32: ">f4"}


def plane(channel, w, h, depth):
    data = decompress(channel.data, channel.compression, w, h, depth, 2)
    raw = np.frombuffer(data, dtype=dtype[depth]).reshape(h, w)
    assert np.isfinite(raw).all()
    return raw


def load(file, item):
    doc = PSDImage.open(file)
    depth = item["depth"]
    assert doc.size == (312, 192) and doc.depth == depth and len(doc) == 2, file
    top = doc[1]
    assert top.kind == "smartobject" and top.name == "Badge"
    assert hashlib.sha256(top.smart_object.data).hexdigest() == item["sha256"]
    record = top.tagged_blocks.get_data(b"SoLd").data
    filters = record[b"filterFX"][b"filterFXList"]
    assert len(filters) == 1 and filters[0][b"Fltr"].classID == b"GsnB"
    assert (
        abs(
            float(filters[0][b"Fltr"][b"Rds "])
            - (1.6 if item["stage"] == "new" else 5.2)
        )
        < 0.001
    )
    entries = doc.tagged_blocks.get_data(b"FEid")
    assert len(entries) == 1
    effect = entries[0]
    assert effect.uuid == record[b"placed"].value.rstrip("\0")
    t, l, b, r = effect.rectangle
    assert l <= top.left and t <= top.top and r >= top.right and b >= top.bottom
    assert effect.depth == depth and tuple(effect.extra.rectangle) == (0, 0, 192, 312)
    actual = plane(effect.extra, 312, 192, depth)
    white = {8: 255, 16: 65535, 32: 1}[depth]
    assert np.all(actual[:, :240] == white)
    assert np.all(actual[:, 240:] == (0 if item["stage"] == "masked" else white))
    layers = []
    for i in (0, 1, 2, 25):
        c = effect.channels[i]
        if depth == 32:
            assert c.compression == 3, file
        base = plane(c, r - l, b - t, depth)
        full = np.zeros((192, 312), dtype=base.dtype)
        full[t:b, l:r] = base
        layers.append(full)
    # In the frame outside the original placed quad the source is transparent.
    assert not np.any(layers[-1][:, :151]) and not np.any(layers[-1][:, 288:])
    assert not np.any(layers[-1][:25]) and not np.any(layers[-1][153:])
    assert np.max(layers[-1]) == white
    merged = np.frombuffer(
        b"".join(doc._record.image_data.get_data(doc._record.header)[:3]),
        dtype=dtype[depth],
    ).astype(float)
    assert np.isfinite(merged).all(), file
    return np.stack(layers).astype(float), merged


refs = {}
for item in items:
    name = item["name"] + ".psd"
    depth = item["depth"]
    a, left = load(root / "expected" / name, item)
    b, right = load(root / "returned" / name, item)
    if depth not in refs:
        refs[depth] = a
    assert np.array_equal(a, refs[depth]), name
    delta = np.max(abs(a - b))
    assert delta <= {8: 0, 16: 1, 32: 0}[depth], (name, delta)
    error = abs(left - right)
    assert error.max() <= {8: 0, 16: 3, 32: 1e-6}[depth], (name, error.max())
    report.append(
        dict(
            name=name,
            depth=depth,
            samples=error.size,
            exact=int(np.sum(error == 0)),
            peak=float(error.max()),
            inputPeak=float(delta),
        )
    )
(root / "verified.json").write_text(
    json.dumps(report, indent=2) + "\n", encoding="utf8"
)
for depth in refs:
    group = [item for item in report if item["depth"] == depth]
    print(
        depth,
        len(group),
        "pairs",
        sum(i["samples"] for i in group),
        "samples",
        sum(i["exact"] for i in group),
        "exact, peak",
        max(i["peak"] for i in group),
        "input peak",
        max(i["inputPeak"] for i in group),
    )
