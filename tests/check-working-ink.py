"""Check temporary CMYK profiles without importing PhotoSuper's decoder."""

import json
import struct
import sys
from pathlib import Path

import numpy as np
from psd_tools import PSDImage

from tone_check import Errors, measure, pair, read_plates


def state(doc, flag):
    assert doc.image_resources.get_data(1039) is None
    mark = doc.image_resources.get_data(1041)
    assert mark == 1 if flag == "untagged" else mark is None


def verify(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == len({r["file"] for r in rows}) in (16, 32)
    assert sum("method" in r for r in rows) == 16
    stats = Errors()
    for row in rows:
        file = row["file"]
        d, a, x = read_plates(root / "input" / file, row)
        r, b, y = read_plates(root / "reference" / file, row)
        assert r.image_resources.get_data(1039)
        state(d, row["state"])
        assert np.array_equal(x, y) and np.array_equal(a, b), file
        assert d[1]._data.tobytes() == r[1]._data.tobytes(), file

        def check(layer, case):
            if "density" in case:
                assert layer.kind == "photofilter" and layer.visible, file
                values = struct.unpack_from(">HHhhh2xIB", layer._data.tobytes())
                assert values[:2] == (2, 7)
                assert (
                    values[2:5]
                    == struct.unpack_from(">HHhhh2xIB", d[1]._data.tobytes())[2:5]
                )
                assert values[5] == round(case["density"] * 100)
                assert values[6] == int(case["preserveLuminosity"])
                return
            assert layer.kind == "gradientmap" and layer._data.is_reversed
            assert all(s.mode == 2 for s in layer._data.color_stops)
            assert layer._data.method == d[1]._data.method

        u, v = pair(root, row, check)
        e = measure(u, v, row["depth"])
        assert e.mean() < 0.04, (file, e.mean())
        if "density" in row:
            assert e.mean() < 0.02, (file, e.mean())
            stats.add(row, e, 7 if row["depth"] == 8 else 1.6)
        else:
            stats.add(row, e, 1 if row["depth"] == 8 else 0.5)
    result = {"checked": len(rows), "errors": stats.result()}
    print(json.dumps(result, indent=2))
    (root / "verified.json").write_text(json.dumps(result, indent=2) + "\n")


def browser(root):
    saved = (root / "web-working.psd").read_bytes()
    assert saved == (root / "untagged8.psd").read_bytes()
    before = PSDImage.open(root / "untagged8.psd")
    tagged = PSDImage.open(root / "web-assigned.psd")
    assert tagged.image_resources.get_data(1039) == PSDImage.open(
        root / "reference/untagged8.psd"
    ).image_resources.get_data(1039)
    assert tagged.image_resources.get_data(1041) is None
    assert before._record.image_data.get_data(
        before._record.header
    ) == tagged._record.image_data.get_data(tagged._record.header)
    print("Browser preserved untagged bytes and embedded only on assignment.")


if __name__ == "__main__":
    root = Path(sys.argv[1] if len(sys.argv) > 1 else "output/working-ink")
    verify(root)
    if "--web" in sys.argv[2:]:
        browser(root)
