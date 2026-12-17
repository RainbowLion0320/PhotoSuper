"""Check the original tables, native profiles and raw process channels."""

import json
import logging
from pathlib import Path
import sys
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


def inspect(path, row):
    d = PSDImage.open(path)
    mode = row["mode"]
    depth = row["depth"]
    n = 4 if mode == "CMYK" else 3
    assert (
        len(d) == 2
        and d[1].visible
        and d[1].kind == "colorlookup"
        and d[0].kind == "pixel"
    )
    assert d.depth == depth and d.color_mode.name.lower() == mode.lower()
    a = d[1].tagged_blocks.get_data(b"clrL")
    assert (
        a[b"lookupType"].enum == b"3DLUT" and a[b"LUTFormat"].enum == b"LUTFormatCUBE"
    )
    assert a[b"dataOrder"].enum == (b"bgrOrder" if row["second"] else b"rgbOrder")
    assert a[b"tableOrder"].enum == (
        b"rgbOrder" if row["second"] and row["n"] % 2 else b"bgrOrder"
    )
    assert not bool(a[b"Dthr"])
    cache = a[b"profile"].value
    assert cache[12:20] == (b"linkCMYK" if n == 4 else b"abstLab ")
    assert cache[36:40] == b"acsp" and len(cache) == int.from_bytes(cache[:4], "big")
    name = a[b"LUT3DFileName"].value.rstrip("\x00")
    assert name == row["preset"] + ".cube"
    table = a[b"LUT3DFileData"].value
    assert b"LUT_3D_SIZE" in table
    planes = d._record.image_data.get_data(d._record.header)
    comp = np.frombuffer(
        b"".join(planes[:n]), dtype="u1" if depth == 8 else ">u2"
    ).astype(np.int32)
    base = np.stack([layer_plane(d[0], c) for c in range(n)])
    assert base.size == comp.size
    return comp, base, table, cache


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    stats = {}
    for r in rows:
        file = r["file"]
        a, x, t, p = inspect(root / "input" / file, r)
        b, y, u, q = inspect(root / "returned" / file, r)
        assert t == u and p == q and np.array_equal(x, y), file
        if r["second"]:
            old = {**r, "second": False}
            _, z, v, w = inspect(root.parent / "returned" / file, old)
            assert t == v and np.array_equal(x, z) and p != w, file
        dep = r["depth"]
        diff = abs(a - b) / (257 if dep == 16 else 1)
        peak = float(diff.max())
        assert peak <= (0.15 if dep == 16 else 1) and diff.mean() < 0.02, (
            file,
            peak,
            diff.mean(),
        )
        row = stats.setdefault(
            r["mode"] + str(dep),
            dict(files=0, samples=0, absolute=0, maximum=0, changed=0),
        )
        row["files"] += 1
        row["samples"] += diff.size
        row["absolute"] += float(diff.sum())
        row["changed"] += int(np.count_nonzero(diff))
        row["maximum"] = max(row["maximum"], peak)
    assert len(stats) == 4
    for row in stats.values():
        assert row["files"] == 12
        row["mean"] = row.pop("absolute") / row["samples"]
    print(stats)
    (root / "verified.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
