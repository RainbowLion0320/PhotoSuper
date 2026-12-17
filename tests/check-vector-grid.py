"""Compare PSD shape alpha planes from PhotoSuper and Photoshop with live redraws."""

import sys
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.WARNING)


def alpha(doc, layer):
    x, y, r, b = layer.bbox
    out = np.zeros((doc.height, doc.width), np.int16)
    i, j = max(x, 0), max(y, 0)
    u, v = min(r, doc.width), min(b, doc.height)
    if u <= i or v <= j:
        return out
    channel = layer._channels[[c.id for c in layer._record.channel_info].index(-1)]
    data = channel.get_data(layer.width, layer.height, 8, doc.version)
    plane = np.frombuffer(data, dtype=np.uint8).reshape(layer.height, layer.width)
    out[j:v, i:u] = plane[j - y : v - y, i - x : u - x]
    return out


def check(root):
    names = json.loads((root / "input" / "cases.json").read_text())
    assert names == ["edges", "polygons", "curves", "shapes"]
    rows = []
    for key in names:
        a = PSDImage.open(root / "input" / (key + ".psd"))
        b = PSDImage.open(root / "returned" / (key + ".psd"))
        assert a.depth == b.depth == 8 and a.size == b.size and len(a) == len(b)
        for i, (x, y) in enumerate(zip(list(a)[1:], list(b)[1:])):
            assert x.name == y.name and x.has_vector_mask() and y.has_vector_mask()
            native = alpha(b, y)
            rebuilt = np.fromfile(
                root / "rebuilt" / (key + "-" + str(i) + ".alpha"), dtype=np.uint8
            ).reshape(native.shape)
            for stage, actual in [("outbound", alpha(a, x)), ("rebuilt", rebuilt)]:
                d = abs(actual - native)
                rows.append(
                    dict(
                        file=key,
                        layer=x.name,
                        stage=stage,
                        samples=d.size,
                        total=int(d.sum()),
                        different=int(np.count_nonzero(d)),
                        peak=int(d.max()),
                    )
                )
    assert len(rows) == 414
    summary = dict(
        files=len(names),
        layers=len(rows) // 2,
        samples=sum(r["samples"] for r in rows),
        different=sum(r["different"] for r in rows),
        peak=max(r["peak"] for r in rows),
    )
    print(json.dumps(summary))
    body = json.dumps(dict(summary=summary, results=rows), indent=2)
    (root / "measurements.json").write_text(body, encoding="utf-8")
    for r in rows:
        assert not r["different"], r
    (root / "verified.json").write_text(body, encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
