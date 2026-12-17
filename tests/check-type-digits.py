"""Independent PSD readback for Photoshop-authored numeric text edits."""

import argparse
import json
import logging
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
# Photoshop's optional print information is unrelated to the type layers.
TYPES.pop(1074, None)


def samples(layer, channel):
    ids = [c.id for c in layer._record.channel_info]
    data = layer._channels[ids.index(channel)]
    d = layer._psd
    pixels = data.get_data(layer.width, layer.height, d.depth, d.version)
    return np.frombuffer(pixels, dtype={8: "u1", 16: ">u2"}[d.depth]).reshape(
        layer.height, layer.width
    )


def coverage(layer):
    d = layer._psd
    assert 0 <= layer.left < layer.right <= d.width
    assert 0 <= layer.top < layer.bottom <= d.height
    result = np.zeros((d.height, d.width), dtype=np.int32)
    result[layer.top : layer.bottom, layer.left : layer.right] = samples(layer, -1)
    return result


def check_title(l, item, text):
    assert l.kind == "type" and l.text == text, (l.name, l.text, text)
    run = l.engine_dict["StyleRun"]["RunArray"][0]["StyleSheet"]["StyleSheetData"]
    font = l.resource_dict["FontSet"][int(run["Font"])]["Name"].value
    assert font == item["font"], (font, item)
    assert abs(float(run["FontSize"]) - item["size"]) < 1e-4
    return np.array(l.transform)


def proof(l, ref):
    # Read straight RGB independent of the display canvas and verify
    # every nonzero native sample. Never infer its value from an RGB PNG.
    hit = samples(l, -1) > 0
    native = samples(ref, -1) > 0
    checked = 0
    for channel in range(3):
        colors = samples(ref, channel)[native]
        assert colors.size > 0 and colors.min() == colors.max()
        vals = samples(l, channel)[hit]
        assert vals.size > 0 and (vals == colors[0]).all(), (
            l.name,
            channel,
            np.unique(vals),
            colors[0],
        )
        checked += vals.size
    return checked


def stats(edited, reference):
    delta = np.abs(coverage(edited) - coverage(reference))
    factor = 255 / (2**edited._psd.depth - 1)
    return dict(
        samples=delta.size,
        changed=int(np.count_nonzero(delta)),
        maximum=float(delta.max()) * factor,
        total=float(delta.sum()) * factor,
    )


def summary(items, name):
    rows = [r[name] for r in items]
    return dict(
        titles=len(items),
        exact=sum(r["changed"] == 0 for r in rows),
        changed=sum(r["changed"] for r in rows),
        maximum=max(r["maximum"] for r in rows),
        total=sum(r["total"] for r in rows),
        samples=sum(r["samples"] for r in rows),
    )


def read_file(path, depth, required):
    d = PSDImage.open(path)
    assert (d.width, d.height, d.depth) == (790, 130, depth)
    assert b"Txt2" in d._record.layer_and_mask_information.tagged_blocks
    layers = {l.name: l for l in d if l.kind == "type"}
    assert len(d) == len(required) + 1 and set(layers) == set(required), path
    return layers


def inspect(root, entry, returned):
    filename = entry["name"]
    depth = 16 if filename == "digits-16.psd" else 8
    labels = [v["label"] for v in entry["rows"]]
    assert len(labels) == len(set(labels)) == 96
    folders = ["authored", "reference", "edited"]
    if returned:
        folders.extend(["recomposed", "returned", "back"])
    data = {k: read_file(root / k / filename, depth, labels) for k in folders}
    plain = read_file(root / "edited" / ("redrawn-" + filename), depth, labels)
    results = []
    for item in entry["rows"]:
        label = item["label"]
        ref = data["reference"][label]
        target = item["target"]
        earlier = item["source"]
        transform = check_title(ref, item, target)
        for k in folders:
            expected = (
                earlier
                if k == "authored"
                else target + {"returned": "!", "back": "?"}.get(k, "")
            )
            value = check_title(data[k][label], item, expected)
            np.testing.assert_allclose(
                value, transform, rtol=0, atol=1e-5, err_msg=label + " " + k
            )
        actual = data["edited"][label]
        result = dict(
            name=label,
            depth=depth,
            lengthChange=len(earlier) != len(target),
            components=proof(actual, ref),
            rendered=stats(actual, ref),
            redrawn=stats(plain[label], ref),
        )
        if returned:
            result["recomposed"] = stats(data["recomposed"][label], actual)
        results.append(result)
    return results


def ui_check(base, folder, manifest):
    results = []
    for entry in manifest:
        depth = 16 if "16" in entry["name"] else 8
        label = "Figure165" if depth == 8 else "Figure104"
        item = next(v for v in entry["rows"] if v["label"] == label)
        file = folder / f"price-{depth}-edited.psd"
        layer = read_file(file, depth, [label])[label]
        native = PSDImage.open(base / "reference" / entry["name"])
        ref = next(l for l in native if l.name == label)
        expected = check_title(ref, item, item["target"])
        np.testing.assert_allclose(
            check_title(layer, item, item["target"]), expected, rtol=0, atol=1e-5
        )
        results.append(
            dict(
                name=label,
                depth=depth,
                components=proof(layer, ref),
                **stats(layer, ref),
            )
        )
    return results


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("root", type=Path)
    args.add_argument("--returned", action="store_true")
    args.add_argument("--browser", type=Path)
    params = args.parse_args()
    root = params.root
    cases = json.loads((root / "edited" / "cases.json").read_text(encoding="utf-8"))
    assert [v["name"] for v in cases] == ["digits-8.psd", "digits-16.psd"]
    for entry in cases:
        name = entry["name"]
        restored = (root / "edited" / ("restored-" + name)).read_bytes()
        assert restored == (root / "authored" / name).read_bytes(), name
    rows = [r for entry in cases for r in inspect(root, entry, params.returned)]
    data = dict(
        components=sum(v["components"] for v in rows),
        better=sum(v["rendered"]["total"] < v["redrawn"]["total"] for v in rows),
        worse=sum(v["rendered"]["total"] > v["redrawn"]["total"] for v in rows),
    )
    for key in ["redrawn", "rendered"] + (["recomposed"] if params.returned else []):
        data[key] = summary(rows, key)
    data["lengthChange"] = summary([v for v in rows if v["lengthChange"]], "rendered")
    data["restoredBytes"] = sum(
        (root / "authored" / v["name"]).stat().st_size for v in cases
    )
    if params.returned:
        assert data["recomposed"]["changed"] == 0
    if params.browser:
        data["browser"] = ui_check(root, params.browser, cases)
        assert max(r["maximum"] for r in data["browser"]) <= 48
    print(data)
    assert data["better"] >= 180 and data["worse"] == 0
    assert data["rendered"]["total"] < data["redrawn"]["total"] * 0.1
    (root / "verified.json").write_text(
        json.dumps(dict(**data, rows=rows), indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
