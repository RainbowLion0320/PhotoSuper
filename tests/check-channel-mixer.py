"""Compare editable mixr records, raw plates and merged channels independently."""

import json
import logging
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.WARNING)


def inspect(path, c, rows):
    d = PSDImage.open(path)
    assert len(d) == 2 and d.depth == c["depth"] and d[0].name == "Ramp", path
    assert d.color_mode.name == c["mode"], path
    n = 4 if c["mode"] == "CMYK" else 3
    record = d[1].tagged_blocks.get_data(b"mixr").tobytes()
    values = np.frombuffer(record, dtype=">i2")
    assert values[0] == 1 and values[1] == int(len(rows) == 1), path
    expect = np.asarray(rows)[:n].copy()
    if n == 3:
        expect[:, 3] = 0
    actual = values[2 : 2 + expect.size].reshape(-1, 5)
    assert np.array_equal(actual, expect), (path, actual, expect)
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[d.depth]

    def planes(raw):
        return np.stack(
            [np.frombuffer(b, dtype=dtype) for b in raw[:n]], axis=1
        ).astype(float)

    def plane(l, channel):
        z = l._channels[[c.id for c in l._record.channel_info].index(channel)]
        return z.get_data(l.width, l.height, d.depth, d.version)

    x = planes([plane(d[0], i) for i in range(n)])
    y = planes(d._record.image_data.get_data(d._record.header))
    assert x.shape == y.shape == (257 * 32, n)
    assert np.isfinite(x).all() and np.isfinite(y).all()
    return x, y


def check(root):
    cases = json.loads((root / "input" / "cases.json").read_text())
    assert len({c["file"] for c in cases}) == len(cases) == 60
    assert {(c["mode"], c["depth"]) for c in cases} == {
        ("RGB", 8),
        ("RGB", 16),
        ("RGB", 32),
        ("CMYK", 8),
        ("CMYK", 16),
    }
    result = []
    for c in cases:
        file = c["file"]
        source, source_y = inspect(root / "input" / file, c, c["settings"])
        a, first = inspect(root / "returned" / file, c, c["settings"])
        b, rebuilt = inspect(root / "rebuilt" / file, c, c["settings"])
        z, modified = inspect(root / "changes" / "input" / file, c, c["next"])
        w, second = inspect(root / "changes" / "returned" / file, c, c["next"])
        assert all(np.array_equal(source, x) for x in (a, b, z, w)), file
        if c["depth"] == 32:
            assert source.min() < 0 and source.max() > 1
            if file == "rgb-32-0.psd":
                assert source_y.min() < 0 and source_y.max() > 1
        for stage, actual, ref in [
            ("source", source_y, first),
            ("rebuilt", rebuilt, first),
            ("changed", modified, second),
        ]:
            delta = abs(actual - ref)
            result.append(
                dict(
                    file=file,
                    mode=c["mode"],
                    depth=c["depth"],
                    stage=stage,
                    samples=delta.size,
                    peak=float(delta.max()),
                    mae=float(delta.mean()),
                    different=int(np.count_nonzero(delta)),
                )
            )

    def stats(rows):
        return dict(
            samples=sum(i["samples"] for i in rows),
            peak=max(i["peak"] for i in rows),
            different=sum(i["different"] for i in rows),
        )

    summary = dict(
        documents=len(cases),
        comparisons=len(result),
        integer=stats([r for r in result if r["depth"] != 32]),
        floating=stats([r for r in result if r["depth"] == 32]),
    )
    print(json.dumps(summary))
    report = json.dumps(dict(summary=summary, results=result), indent=2)
    (root / "measurements.json").write_text(report, encoding="utf-8")
    for r in result:
        assert r["peak"] <= (3e-7 if r["depth"] == 32 else 0), r
    (root / "verified.json").write_text(report, encoding="utf-8")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
