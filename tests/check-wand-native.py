"""Independent layer and selection readback before and after Photoshop editing."""

import argparse
import json
from pathlib import Path
import numpy as np
from selection_check import read, compare


def edits(path, original, mode, has_browser=False):
    masks, pixels, scale = read(path)
    target = np.zeros((233, 337), dtype=bool)
    target[:56, :60] = True
    right = np.zeros_like(target)
    right[:56, 60:120] = True
    for name in ["Native"] + (["Browser"] if has_browser else []):
        assert np.array_equal(masks[name], target * scale), (path, name)
    assert np.array_equal(pixels[:-1, target], original[:-1, target]), path
    assert np.all(pixels[-1, target] == 0), path
    white = np.full(len(pixels), scale)
    if mode == "Lab":
        white[1:3] = (scale + 1) // 2
    assert np.all(pixels[:, right] == white[:, None]), (path, pixels[:, 20, 80], white)
    fixed = ~(target | right)
    assert np.array_equal(pixels[:, fixed], original[:, fixed]), path
    return int(fixed.sum() * len(pixels))


def run(root, edited, browser):
    counts = {
        "documents": 0,
        "savedMasks": 0,
        "adobeSelections": 0,
        "coverageSamples": 0,
        "peakFileUnits": 0,
        "secondMasks": 0,
        "untouchedValues": 0,
        "browser": 0,
    }
    rows = json.loads((root / "input" / "cases.json").read_text())
    assert len(rows) == 10
    for row in rows:
        name = row["name"]
        saved, base, scale = read(root / "input" / row["file"])
        host, original, host_scale = read(root / "returned" / (name + ".psd"))
        assert scale == host_scale
        labels = row["labels"] + ["Native"]

        def coverage(a):
            return np.rint(a.astype(float) * 255 / scale).astype(np.uint8)

        for key in labels:
            peak = compare(saved[key], host[key], scale)
            counts["peakFileUnits"] = max(peak, counts["peakFileUnits"])
            counts["savedMasks"] += 1
            if key == "Native" or row["depth"] == 32:
                continue
            native = host["PS_" + key]
            assert np.array_equal(coverage(saved[key]), coverage(native)), (name, key)
            counts["adobeSelections"] += 1
            counts["coverageSamples"] += int(native.size)
        counts["documents"] += 1
        if edited:
            changed = root / "edited" / "input" / row["file"]
            counts["untouchedValues"] += edits(changed, original, row["mode"])
            current, pixels, _ = read(changed)
            final, back, _ = read(root / "edited" / "returned" / (name + ".psd"))
            for key in labels + (
                [] if row["depth"] == 32 else ["PS_" + label for label in row["labels"]]
            ):
                compare(host[key], current[key], scale)
                compare(current[key], final[key], scale)
                counts["secondMasks"] += 1
            compare(pixels[-1], back[-1], scale)
            visible = pixels[-1] > 0
            compare(pixels[:-1, visible], back[:-1, visible], scale)
        if browser and name.removeprefix("edge-wand-") in [
            "cmyk8",
            "rgb16",
            "lab16",
            "grayscale32",
            "rgb8",
            "grayscale8",
        ]:
            file = root / row["file"].replace("edge-wand-", "browser-")
            counts["untouchedValues"] += edits(file, base, row["mode"], True)
            counts["browser"] += 1
    assert counts["savedMasks"] == 140 and counts["adobeSelections"] == 104
    assert not edited or counts["secondMasks"] == 244
    assert not browser or counts["browser"] == 6
    print(json.dumps(counts))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("root", type=Path)
    p.add_argument("--edit", action="store_true")
    p.add_argument("--browser", action="store_true")
    o = p.parse_args()
    run(o.root, o.edit, o.browser)
