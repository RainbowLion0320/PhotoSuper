"""Read comp indexes, layer IDs, state references and flags independently."""
import json
import logging
from pathlib import Path
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def check(file, step):
    doc = PSDImage.open(file)
    index = doc.image_resources.get_data(1065)
    comps = index[b"list"]
    assert step["ids"] == [int(c[b"compID"]) for c in comps], "index"
    assert step["active"] == int(index[b"lastAppliedComp"]), "active ID"
    new = "-record." in step["filename"]
    if new:
        assert comps[-1][b"Nm  "].value.rstrip("\0") == "Proof • 全部", "name"
        assert comps[-1][b"comment"].value.rstrip("\0") == "Native test", "comment"
        assert int(comps[-1][b"capturedInfo"]) == 15
    records = doc._record._get_layer_info().layer_records
    for i, expected, visible, opacity in step["layers"]:
        record = records[i]
        assert visible == int(record.flags.visible) and opacity == record.opacity, "layer settings"
        if not new:
            continue
        layer_id = record.tagged_blocks.get_data(b"lyid")
        assert layer_id == expected, ("layer ID", layer_id, expected)
        metadata = record.tagged_blocks.get_data(b"shmd")
        data = next(m.data for m in metadata if m.key == b"cmls")
        assert int(data[b"LyrI"]) == layer_id, "metadata ID"
        states = data[b"layerSettings"]
        ids = [int(i) for s in states for i in s[b"compList"]]
        assert ids.count(0) == ids.count(step["active"]) == 1, "state IDs"
        state = next(s for s in states if step["active"] in s[b"compList"])
        assert state[b"enab"].value == bool(visible), "visibility"
        assert abs(state[b"blendOptions"][b"Opct"].value * 2.55 - opacity) < 1.01, "opacity"
        assert int(state[b"Ofst"][b"Hrzn"]) == int(state[b"Ofst"][b"Vrtc"]) == 0, "offset"


def main():
    if not __debug__:
        raise RuntimeError("requires Python assertions")
    root, source = map(Path, sys.argv[1:])
    for line in source.read_text().splitlines():
        s = json.loads(line)
        result = {"file": s["file"], "verified": 0, "layers": 0}
        try:
            if "error" in s:
                raise ValueError(s["error"])
            if s.get("fixed"):
                result["fixed"] = True
            else:
                assert len(s["checks"]) == s["existing"] + 1
                for item in s["checks"]:
                    name = item["filename"]
                    assert name and Path(name).name == name
                    check(root / name, item)
                    result["verified"] += 1
                    result["layers"] += len(item["layers"])
                result["ok"] = True
        except Exception as e:
            result["error"] = repr(e)
        print(json.dumps(result))


if __name__ == "__main__":
    main()
