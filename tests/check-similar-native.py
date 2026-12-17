"""Compare coverage, raw swatches, layers and reloaded selections in two Photoshop sessions."""

import argparse
import json
from pathlib import Path
import numpy as np
from selection_check import read, compare


def run(root, edited, browser):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len({(row["mode"], row["depth"]) for row in rows}) == len(rows) == 10
    masks = samples = layers = second = web = 0
    peaks = {}
    for row in rows:
        file, name = row["file"], row["name"]
        source, base, scale = read(root / "input" / file)
        first, pixels, host_scale = read(root / "returned" / (name + ".psd"))
        assert host_scale == scale == {8: 255, 16: 65535, 32: 1}[row["depth"]]
        peak = compare(base, pixels, scale)
        peaks[row["depth"]] = max(peaks.get(row["depth"], 0), peak)
        layers += base.size

        def coverage(x):
            return np.rint(x.astype(float) * (255 / scale))

        def match(a, b, label):
            assert np.array_equal(coverage(a), coverage(b)), (file, label)

        equal = (base[:-1] == base[:-1, 13:14, 12:13]).all(axis=0) & (base[-1] > 0)
        assert np.array_equal(source["Native"], equal * scale), file
        seed = np.zeros_like(equal, dtype=float)
        seed[80:182, 51:221] = np.rint(np.arange(170) * 255 / 169)
        assert np.array_equal(coverage(source["Seed"]), seed)
        keys = row["labels"] + ["Seed", "Native"]
        for k in keys:
            assert np.array_equal(source[k], first[k]), (file, k)
        for k in row["labels"]:
            match(source[k], first["PS_" + k], k)
            masks += 1
            samples += equal.size
        if edited:
            current, changed, _ = read(root / "edited/input" / file)
            final, back, _ = read(root / "edited/returned" / (name + ".psd"))
            assert np.array_equal(pixels, changed) and np.array_equal(changed, back), (
                file
            )
            for k in keys + ["PS_" + label for label in row["labels"]]:
                assert np.array_equal(first[k], current[k]) and np.array_equal(
                    current[k], final[k]
                ), (file, k)
                second += 1
            target = np.zeros_like(equal)
            target[:56, :60] = True
            for m in [current, final]:
                assert np.array_equal(m["Local"], target * scale), file
                match(m["Copied"], first["PS_Global"], "Copied")
            layers += changed.size
        if browser and name.removeprefix("edge-similar-") in {
            "rgb8",
            "rgb32",
            "grayscale16",
            "lab16",
            "cmyk8",
            "cmyk16",
        }:
            saved, untouched, _, mask = read(
                root / file.replace("edge-similar-", "browser-"), mask=True
            )
            assert np.array_equal(untouched, base), file
            for k in keys:
                assert np.array_equal(source[k], saved[k]), (file, k)
            match(saved["Direct"], first["PS_Feather"], "direct")
            match(saved["Alpha 16"], first["PS_Soft"], "channel")
            match(mask, first["PS_Feather"], "layer mask")
            web += 1
    assert masks == 120 and (not edited or second == 260) and (not browser or web == 6)
    print(
        json.dumps(
            dict(
                documents=len(rows),
                adobeSelections=masks,
                coverageSamples=samples,
                peakLayerUnits=peaks,
                layerSamples=layers,
                secondMasks=second,
                browser=web,
            )
        )
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--edit", action="store_true")
    parser.add_argument("--browser", action="store_true")
    args = parser.parse_args()
    run(args.root, args.edit, args.browser)
