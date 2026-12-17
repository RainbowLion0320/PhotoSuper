"""Check compound paths, layer settings and the raster caches Adobe regenerates."""

import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage
from vector_layers import read_layers

logging.disable(logging.WARNING)


def signature(layer):
    st = layer.tagged_blocks.get_data(b"vstk")
    return (
        layer.name,
        bool(st[b"fillEnabled"]),
        bool(st[b"strokeEnabled"]),
        st[b"strokeStyleLineAlignment"].enum,
        st[b"strokeStyleLineJoinType"].enum,
        st[b"strokeStyleLineCapType"].enum,
        st[b"strokeStyleLineWidth"].value,
        st[b"strokeStyleLineDashOffset"].value,
        tuple(v.value for v in st[b"strokeStyleLineDashSet"]),
        tuple(
            (p.operation, tuple((q.preceding, q.anchor, q.leaving) for q in p))
            for p in layer.vector_mask.paths
        ),
    )


def check(root, arcs=False):
    names = json.loads((root / "input/cases.json").read_text())
    assert len(names) == len(set(names)) == (12 if arcs else 15)
    rows = []
    for name in names:
        a, b = [
            PSDImage.open(root / folder / (name + ".psd"))
            for folder in ("input", "returned")
        ]
        size = (312, 192)
        if arcs:
            head, x, y = name.split("-")
            assert head == "arc" and len(a) == len(b) == 33
            size = (2 * int(x) + 24, 2 * int(y) + 24)
        assert a.size == b.size == size and a.depth == b.depth == 8
        props = [signature(layer) for layer in list(a)[1:]]
        assert props == [signature(layer) for layer in list(b)[1:]], name
        source, target = read_layers(a), read_layers(b)
        for i, (layer, native) in enumerate(target.items()):
            actual = np.fromfile(
                root / "rebuilt" / (name + "-" + str(i) + ".bin"), dtype=np.uint8
            ).reshape(native.shape)
            group = (
                "fill"
                if layer == "fill"
                else "dash"
                if layer.startswith(("dash-", "ink-"))
                else name.split("-")[0]
            )
            if arcs:
                assert np.array_equal(source[layer][:, :, 0], actual[:, :, 0]), (
                    name,
                    layer,
                )
            for stage, data in (("saved", source[layer]), ("redrawn", actual)):
                d = np.abs(np.rint(data) - np.rint(native))
                if arcs:
                    # White on transparent. Color under zero alpha is unspecified.
                    assert not props[i][1] and props[i][2] and props[i][8]
                    assert not np.any(d[:, :, 0] != d[:, :, 1]), (name, layer, stage)
                    d = d[:, :, 0]
                    group = stage
                rows.append(
                    dict(
                        file=name,
                        layer=layer,
                        group=group,
                        stage=stage,
                        samples=int(d.size),
                        total=int(d.sum()),
                        above2=int((d > 2).sum()),
                        peak=int(d.max()),
                    )
                )
    assert len(rows) == (768 if arcs else 270)
    summary = {}
    groups = (
        ("saved", "redrawn")
        if arcs
        else ("fill", "inside", "outside", "center", "dash")
    )
    for k in groups:
        q = [row for row in rows if row["group"] == k]
        summary[k] = dict(
            measurements=len(q),
            samples=sum(x["samples"] for x in q),
            total=sum(x["total"] for x in q),
            above2=sum(x["above2"] for x in q),
            peak=max(x["peak"] for x in q),
        )
    print(json.dumps(summary))
    body = json.dumps(dict(summary=summary, rows=rows), indent=2)
    (root / "measurements.json").write_text(body, encoding="utf-8")
    if not arcs:
        assert summary["fill"]["peak"] == 0
    limits = (
        (("saved", 31, 11050), ("redrawn", 31, 11050))
        if arcs
        else (
            ("inside", 6, 60),
            ("outside", 2, 0),
            ("center", 11, 350),
            ("dash", 18, 12200),
        )
    )
    for k, peak, over in limits:
        assert summary[k]["peak"] <= peak and summary[k]["above2"] <= over, k
    (root / "verified.json").write_text(body, encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]), "--arcs" in sys.argv)
