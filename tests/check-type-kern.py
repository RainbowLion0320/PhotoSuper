"""Check PS kerningRange log, local TySh and independently decoded layer planes."""

import logging
import json
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
AA = {
    "none": 0,
    "crisp": 1,
    "strong": 2,
    "smooth": 3,
    "sharp": 4,
    "platformLCD": 6,
    "platform": 7,
}


def load(root, stage, bits):
    psd = PSDImage.open(root / stage / f"pairs-{bits}.psd")
    assert psd.depth == bits and psd.size == (740, 240)
    layers = {l.name: l for l in psd if l.kind == "type"}
    assert len(layers) == 16 and len(psd) == 17
    return layers


def check(l, item, edited):
    text = item["text"] + ("!" if edited else "")
    assert l.text.replace("\r", "\n") == text, (l.name, text, l.text)
    assert int(l.engine_dict["AntiAlias"]) == AA[item["antiAlias"]]
    styles = l.engine_dict["StyleRun"]
    pairs = []
    i = 0
    for n, run in zip(styles["RunLengthArray"], styles["RunArray"], strict=True):
        props = run["StyleSheet"]["StyleSheetData"]
        assert int(n) > 0
        if not bool(props["AutoKerning"]):
            for j in range(i, i + int(n)):
                if j and j < len(text) and "\n" not in text[j - 1 : j + 1]:
                    pairs.append([j - 1, int(props["Kerning"])])
        i += int(n)
    assert i == len(text) + 1
    assert pairs == item["pairs"], (l.name, text, pairs, item["pairs"])

    root = l._psd.tagged_blocks.get_data(b"Txt2")
    index = int(l._data.text_data[b"TextIndex"])
    assert index >= 0
    if "1" in root:
        m = root["1"]["1"][index]["0"]
        runs = m.get("8", {}).get("0", [])
        optical = [int(r["0"]["0"]["6"].get("11", 1)) == 2 for r in m["6"]["0"]]
        data, value, length = "0", "0", "1"
        aa = int(m.get("10", {}).get("0", 3))
    else:
        m = root["DocumentObjects"]["TextObjects"][index]["Model"]
        runs = m.get("KernRun", {}).get("RunArray", [])
        optical = [
            int(r["RunData"]["StyleSheet"]["Features"].get("AutoKern", 1)) == 2
            for r in m["StyleRun"]["RunArray"]
        ]
        data, value, length = "RunData", "ManualKern", "Length"
        aa = int(m.get("StorySheet", {}).get("AntiAlias", 3))
    assert aa == AA[item["antiAlias"]], (l.name, aa)
    assert any(optical) == item["optical"], (l.name, optical)
    parts, pos = [], 0
    for row in runs:
        n = int(row[length])
        assert n > 0
        if value in row[data]:
            parts.extend([j, int(row[data][value])] for j in range(pos, pos + n))
        pos += n
    if runs:
        assert pos == i, (l.name, pos, i)
    assert parts == pairs, (l.name, parts, pairs)


def pixels(l):
    d = l._psd
    data = l._channels[[c.id for c in l._record.channel_info].index(-1)]
    raw = data.get_data(l.width, l.height, d.depth, d.version)
    out = np.zeros((d.height, d.width), np.int32)
    assert 0 <= l.left < l.right <= d.width and 0 <= l.top < l.bottom <= d.height
    out[l.top : l.bottom, l.left : l.right] = np.frombuffer(
        raw, dtype={8: "u1", 16: ">u2"}[d.depth]
    ).reshape(l.height, l.width)
    assert out.any()
    return out


def check_pass(root, initial):
    stage = "initial" if initial else "changed"
    output = "recomposed" if initial else "returned"
    other = "reference" if initial else "edited"
    values = json.loads((root / stage / "values.json").read_text(encoding="utf-8"))
    logs = (root / output / "host.tsv").read_text(encoding="utf-8-sig").splitlines()
    logged = {}
    for line in logs:
        bits, op, name, data = line.split("\t")
        logged[(int(bits), op, name)] = data
    assert len(logged) == len(logs) == len(values) * 8
    total = count = changed = peak = 0
    for bits in (8, 16):
        local, host, ref = [
            load(root, folder, bits) for folder in (stage, output, other)
        ]
        for item in values:
            name = item["name"]
            expected = ",".join(f"{i}={k}" for i, k in item["pairs"]) or "-"
            for step in ["open", "recompose", "reopen", other]:
                assert logged[(bits, step, name)] == expected, (name, step, bits)
            check(local[name], item, False)
            check(host[name], item, False)
            check(ref[name], item, not initial)
            a, b = pixels(local[name]), pixels(host[name])
            if initial:
                assert np.array_equal(b, pixels(ref[name])), (name, bits)
            error = np.abs(a - b) / (257 if bits == 16 else 1)
            total += float(error.sum())
            count += a.size
            changed += int((error > 2).sum())
            peak = max(peak, float(error.max()))
    return dict(
        titles=len(values) * 2,
        pairs=sum(len(i["pairs"]) for i in values) * 2,
        hostReads=len(logged),
        nativeExactSamples=count if initial else None,
        localPreview=dict(
            samples=count, mean=total / count, peak=peak, overTwo=changed
        ),
    )


if __name__ == "__main__":
    root = Path(sys.argv[1])
    result = {"original": check_pass(root, True), "modified": check_pass(root, False)}
    print(json.dumps(result))
    (root / "verified.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
