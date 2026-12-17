"""Independently check adjustment values, source channels and native RGB merges."""

from pathlib import Path
import logging
import sys
import json
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)


def layer_plane(l, index=0):
    a = l._channels[[c.id for c in l._record.channel_info].index(index)]
    d = l._psd.depth
    b = a.get_data(l.width, l.height, d, l._psd.version)
    return np.frombuffer(b, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d]).reshape(
        l.height, l.width
    )


def load(f, r):
    d = PSDImage.open(f)
    assert d.size == (r["width"], r["height"]) and d.depth == r["depth"]
    assert len(d) == 2 and d[0].kind == "pixel" and d[1].kind == "vibrance"
    assert (
        d[1].visible
        and d[1].vibrance == r["vibrance"]
        and d[1].saturation == r["saturation"]
    )
    raw = d._record.image_data.get_data(d._record.header)
    merged = np.frombuffer(b"".join(raw[:3]), "u1" if d.depth == 8 else ">u2").astype(
        np.int32
    )
    base = np.stack([layer_plane(d[0], j) for j in range(3)]).astype(np.int32)
    assert merged.size == base.size
    return merged, base


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    stats = {}
    for r in rows:
        depth = r["depth"]
        stats.setdefault(
            depth, dict(files=0, samples=0, maximum=0, changed=0, absolute=0)
        )
        a, x = load(root / "input" / r["file"], r)
        b, y = load(root / "returned" / r["file"], r)
        assert np.max(np.abs(x - y)) <= (1 if depth == 16 else 0), r
        if root.name == "edited":
            previous = PSDImage.open(root.parent / "returned" / r["file"])
            for c in range(3):
                assert np.array_equal(x[c], layer_plane(previous[0], c)), r
        err = np.abs(a - b) / (257 if depth == 16 else 1)
        peak = float(err.max())
        mean = float(err.mean())
        assert peak <= (0.5 if depth == 16 else 1) and mean < 0.015, (r, peak, mean)
        t = stats[depth]
        t["files"] += 1
        t["samples"] += err.size
        t["changed"] += int(np.count_nonzero(err))
        t["maximum"] = max(t["maximum"], peak)
        t["absolute"] += float(err.sum())
    assert set(stats) == {8, 16}
    for t in stats.values():
        assert t["files"] == 16
        t["mean"] = t.pop("absolute") / t["samples"]
    print(stats)
    (root / "verified.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
