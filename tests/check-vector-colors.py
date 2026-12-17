"""Check Photoshop's raw shape caches separately from its RGB composite."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np
from tone_check import PSDImage


def rgba(doc, layer):
    assert doc.depth == 8
    planes = {k.id: q for k, q in zip(layer._record.channel_info, layer._channels)}
    return np.stack(
        [
            np.frombuffer(
                planes[i].get_data(layer.width, layer.height, doc.depth, doc.version),
                dtype=np.uint8,
            )
            for i in (0, 1, 2, -1)
        ],
        axis=1,
    )


def rgb(doc):
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    planes = doc._record.image_data.get_data(doc._record.header)
    a = np.stack([np.frombuffer(p, dtype=dtype) for p in planes[:3]], axis=1)
    assert a.shape == (doc.width * doc.height, 3) and np.isfinite(a).all()
    return a


def raw_chart(a, b):
    digest = sha256()
    count = 0
    for x, y in zip(list(a)[1:], list(b)[1:]):
        assert x.bbox == y.bbox
        raw = rgba(b, y)
        # Intentionally include zero alpha to catch premultiplied round trips.
        assert np.array_equal(rgba(a, x), raw), x.name
        digest.update(raw.tobytes())
        count += len(raw)
    print("RGBA", count, digest.hexdigest())
    assert count == 127800
    assert digest.hexdigest() == "f862ba3b315c86a336d3d8cea563af28b56fa3f511ab135160f2b8fb600dbaee"


def check_corners(name, a, b):
    for x, y in zip(list(a)[1:], list(b)[1:]):
        assert x.name in ("plain", "frame", "dash", "fade", "only")
        p, q = rgba(a, x), rgba(b, y)
        assert x.bbox == y.bbox
        visible = (p[:, 3] > 0) & (q[:, 3] > 0)
        assert visible.any()
        d = np.abs(p.astype(np.int16) - q)
        if x.name == "dash":
            assert d[:, 3].max() <= 10 and d[visible, :3].sum() <= 1000
        elif name == "polygon":
            assert d[:, 3].max() <= 1 and d[visible, :3].max() <= 2
        else:
            assert not d[:, 3].any() and not d[visible, :3].any()
        if x.name == "only":
            assert np.all(p[visible, :3] == [84, 39, 149])
            assert np.all(q[visible, :3] == [84, 39, 149])


def check(root):
    # Bounds for the complete chart, in native 8-bit, 16-bit or float units.
    limits = {
        "stroke8": (0, 0),
        "sheet8": (0, 0),
        "sheet16": (3, 182000),
        "sheet32": (0.00001, 0.09),
        "ellipse": (6, 400),
        "rectangle": (5, 130),
        "polygon": (1, 70),
        "inside-ellipse": (0, 0),
        "inside-rectangle": (0, 0),
        "center-ellipse": (27, 38200),
        "center-rectangle": (0, 0),
        "outside-ellipse": (0, 0),
        "outside-rectangle": (1, 5),
    }
    assert json.loads((root / "input" / "cases.json").read_text()) == list(limits)
    results = {}
    for name, (peak, total) in limits.items():
        a, b = [
            PSDImage.open(root / folder / (name + ".psd"))
            for folder in ("input", "returned")
        ]
        corners = name in ("ellipse", "rectangle", "polygon")
        depth = int(name[5:]) if name.startswith("sheet") else 8
        assert a.size == b.size and a.depth == b.depth == depth
        assert len(a) == len(b) == (6 if corners else 21)
        for x, y in zip(list(a)[1:], list(b)[1:]):
            assert x.name == y.name and x.has_vector_mask() and y.has_vector_mask()
        if name == "stroke8":
            raw_chart(a, b)
        if corners:
            check_corners(name, a, b)
        ref = rgb(b)
        if name == "sheet8":
            assert sha256(ref.tobytes()).hexdigest() == "08241181c8de1e00bae2b6205d5d12d0681fc5d2b267e51046d05e5b36fa8897"
        d = np.abs(rgb(a).astype(np.float64) - ref)
        results[name] = dict(
            samples=d.size,
            changed=int(np.count_nonzero(d)),
            mae=float(d.mean()),
            peak=float(d.max()),
        )
        print(name, results[name])
        assert d.max() <= peak and d.sum() <= total, name
    (root / "verified.json").write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
