"""Compare PSD shape alpha planes from PhotoSuper and Photoshop with live redraws."""

import sys
import json
import logging
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

from vector_layers import alpha

logging.disable(logging.WARNING)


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
