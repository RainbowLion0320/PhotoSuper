"""Read the actual channel planes Adobe rewrote, without PhotoSuper or its PSD codec."""

import json
import logging
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage
from vector_layers import read_layers

logging.disable(logging.WARNING)


def dash_values(layer):
    st = layer.tagged_blocks.get_data(b"vstk")
    (path,) = layer.vector_mask.paths
    return (
        layer.name,
        st[b"strokeStyleLineAlignment"].enum,
        st[b"strokeStyleLineCapType"].enum,
        st[b"strokeStyleLineWidth"].value,
        st[b"strokeStyleLineDashOffset"].value,
        tuple((k.preceding, k.anchor, k.leaving) for k in path),
        [v.value for v in st.get(b"strokeStyleLineDashSet", [])],
    )


root = Path(sys.argv[1])
names = json.loads((root / "input" / "cases.json").read_text())
report = []
discarded = 0
for name in names:
    docs = [
        PSDImage.open(root / part / (name + ".psd")) for part in ("input", "returned")
    ]
    if "--dashes" in sys.argv:
        for x, y in zip(list(docs[0])[1:], list(docs[1])[1:]):
            a, b = dash_values(x), dash_values(y)
            assert a[:-1] == b[:-1], (name, x.name, a[:-1], b[:-1])
            if len(a[-1]) == 1:
                assert a[-1] == [9] and b[-1] == [], (name, x.name)
                discarded += 1
            else:
                assert np.allclose(a[-1], b[-1], rtol=0, atol=1e-6), (name, x.name)
    a, b = map(read_layers, docs)
    assert a.keys() == b.keys(), name
    for item, x in a.items():
        delta = np.abs(x - b[item])
        peak = float(delta.max())
        mae = float(delta.mean())
        report.append(
            dict(
                file=name,
                layer=item,
                peak=peak,
                mae=mae,
                above2=int((delta > 2).sum()),
                samples=int(delta.size),
            )
        )
        if name.startswith("compound-") and item not in ["bow", "wave"]:
            assert peak == 0, (name, item, peak)
        if name == "flat-sub":
            assert peak == 0, (name, item, peak)
        if name.startswith("dot-"):
            assert peak <= 16, (name, item, peak)
        if (name, item) in [
            ("compound-outer", "bow"),
            ("cap-outer", "star"),
            ("cap-square", "star"),
        ]:
            # Premultiplication can contribute a fractional level.
            assert peak < 2.5, (name, item, peak)
        assert mae <= 0.28, (name, item, mae)
        if item == "free":
            limits = {
                "cap-square": 35,
                "cap-dash": 65,
                "flat-dash": 25,
                "cap-outer": 130,
            }
            assert peak <= limits.get(name, 185), (name, item, peak)
exact = sum(r["peak"] == 0 for r in report)
over = sum(r["above2"] for r in report)
samples = sum(r["samples"] for r in report)
mae = sum(r["mae"] * r["samples"] for r in report) / samples
if "--dashes" in sys.argv:
    assert len(names) == 27 and len(report) == 1161 and discarded == 27
    assert exact >= 990 and over <= 3000 and mae < 0.001
    assert max(r["peak"] for r in report) <= 30
    assert all(not r["peak"] for r in report if "-butt-" in r["file"])
    print("Adobe discarded", discarded, "single-entry patterns")
elif "--round" in sys.argv:
    assert len(names) == 18 and len(report) == 648
    assert exact >= 216 and over <= 89000 and mae <= 0.01347
    assert max(r["peak"] for r in report) <= 60
else:
    assert len(names) == 27 and len(report) == 390
    assert exact >= 194 and over <= 39250 and mae <= 0.00831
    curved = [
        r
        for r in report
        if r["file"] in ("flat-dash", "cap-dash", "cap-offset", "cap-odds")
        and r["layer"] in ("round", "oval", "circle")
    ]
    assert len(curved) == 12 and max(r["peak"] for r in curved) <= 16
    assert sum(r["above2"] for r in curved) <= 1400
(root / "verified.json").write_text(json.dumps(report, indent=2))
print(
    len(names),
    len(report),
    samples,
    exact,
    over,
    round(mae, 6),
)
