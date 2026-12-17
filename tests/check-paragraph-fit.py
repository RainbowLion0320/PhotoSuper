"""Read PSD layers independently and compare two Photoshop compositions."""

import json
import sys
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)


def layers(path, depth):
    psd = PSDImage.open(path)
    assert psd.depth == depth and psd.size == (600, 620)
    result = {l.name: l for l in psd if l.kind == "type"}
    assert len(result) == 64 and len(psd) == 65
    return result


def pixels(l):
    ids = [c.id for c in l._record.channel_info]
    raw = l._channels[ids.index(-1)].get_data(
        l.width, l.height, l._psd.depth, l._psd.version
    )
    samples = np.frombuffer(raw, dtype={8: "u1", 16: ">u2"}[l._psd.depth]).reshape(
        l.height, l.width
    )
    a = np.zeros((620, 600), dtype=samples.dtype)
    assert 0 <= l.left < l.right <= 600 and 0 <= l.top < l.bottom <= 620
    a[l.top : l.bottom, l.left : l.right] = samples
    assert np.any(a)
    return a


def verify(l, row, grown=False, edited=False):
    text = row["op"]["text"] + ("!" if edited else "")
    assert l.text.replace("\r", "\n") == text, (l.name, l.text)
    assert np.allclose(l.transform, [1, 0, 0, 1, 47, 46], atol=0.001)
    engine = l.engine_dict
    box = engine["Rendered"]["Shapes"]["Children"][0]["Cookie"]["Photoshop"]
    bounds = [float(v) for v in box["BoxBounds"]]
    expected = row["frame"].copy()
    if grown:
        expected[3] = 900
    assert int(box["ShapeType"]) == 1 and np.allclose(bounds, expected, atol=0.001), (
        l.name,
        bounds,
        expected,
    )
    if edited:
        return
    pars = engine["ParagraphRun"]["RunArray"]
    assert len(pars) >= 1
    for para in pars:
        props = para["ParagraphSheet"]["Properties"]
        assert bool(props["EveryLineComposer"]) == row["op"]["everyLine"]
        assert not bool(props["AutoHyphenate"])
    styles = engine["StyleRun"]
    sizes = [
        float(s["StyleSheet"]["StyleSheetData"]["FontSize"]) for s in styles["RunArray"]
    ]
    assert np.allclose(sizes, row["sizes"], atol=0.001), (l.name, sizes, row["sizes"])
    assert sum(int(n) for n in styles["RunLengthArray"]) == len(text) + 1


def check(root, name, depth):
    data = json.loads((root / (name + ".json")).read_text(encoding="utf-8"))
    assert len(data) == 64
    local = layers(root / (name + ".psd"), depth)
    native = root / "native"
    host, long, edited = [
        layers(native / f"{name}-{suffix}.psd", depth)
        for suffix in ("host", "long", "edited")
    ]
    total = 0
    changed = 0
    delta = 0
    peak = 0
    failed = []
    for row in data:
        k = row["label"]
        verify(local[k], row)
        verify(host[k], row)
        verify(long[k], row, True)
        verify(edited[k], row, True, True)
        a, b = pixels(host[k]), pixels(long[k])
        if not np.array_equal(a, b):
            failed.append(k)
        diff = np.abs(pixels(local[k]).astype("i4") - a.astype("i4")) * (
            255 / (65535 if depth == 16 else 255)
        )
        total += a.size
        delta += float(diff.sum())
        changed += int((diff > 2).sum())
        peak = max(peak, float(diff.max()))
    return dict(
        depth=depth,
        frames=len(data),
        samples=total,
        changedAfterGrowing=failed,
        edited=len(edited),
        localVsHost=dict(mean=delta / total, peak=peak, aboveTwo=changed),
    )


if __name__ == "__main__":
    root = Path(sys.argv[1])
    result = {k: check(root, k, d) for k, d in (("single", 8), ("every", 16))}
    print(json.dumps(result))
    assert not any(v["changedAfterGrowing"] for v in result.values())
    (root / "verified.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
