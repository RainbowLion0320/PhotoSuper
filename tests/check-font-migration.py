"""Check independent EngineData font runs after remapping, including native re-edits."""
import argparse
import json
import logging
from pathlib import Path

from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.getLogger("psd_tools").setLevel(logging.ERROR)
TYPES.pop(1074, None)

base = Path("output/playwright")
rules = {
    "ArialMT": "Georgia",
    "Georgia": "ArialMT",
    "Arial-BoldMT": "Arial-ItalicMT",
    "PingFangSC-Semibold": "MicrosoftYaHei-Bold",
}
expected = {
    "FIELD NOTES": [(12, "ArialMT")],
    "NORTH": [(6, "PingFangSC-Semibold")],
    "Alpha Bravo Gamma": [(6, "ArialMT"), (5, "Georgia"), (1, "ArialMT"), (6, "Arial-BoldMT")],
    "Alpine study": [(13, "Georgia")],
}

def run_info(layer):
    runs = layer.engine_dict["StyleRun"]
    fonts = layer.resource_dict["FontSet"]
    result, colors = [], []
    for length, run in zip(runs["RunLengthArray"], runs["RunArray"], strict=True):
        data = run["StyleSheet"]["StyleSheetData"]
        result.append((int(length), fonts[int(data["Font"])]["Name"].value))
        colors.append(tuple(float(value) for value in data["FillColor"]["Values"]))
    return result, colors

def check(file, kind):
    psd = PSDImage.open(file)
    assert psd.size == (640, 388) and psd.depth == 8
    text = {l.name: l for l in psd.descendants() if l.kind == "type"}
    assert set(text) == set(expected)
    assert text["FIELD NOTES"].parent.name == "Permanent"
    for name, layer in text.items():
        native = kind == "return" and name == "Alpine study"
        assert layer.text == ("Alpine return" if native else name)
        actual, colors = run_info(layer)
        wanted = expected[name]
        if name != "FIELD NOTES" and kind != "original":
            wanted = [(n + int(native), rules[f]) for n, f in wanted]
        assert actual == wanted, (file, name, actual, wanted)
        if name == "Alpha Bravo Gamma":
            assert colors[0] == colors[2] == colors[3] and colors[1] != colors[0], colors
    return {"filename": file.name, "kind": kind, "bytes": file.stat().st_size, "layers": 4, "runs": 7}


def check_glyphs(file, second_font=False, appended=False):
    psd = PSDImage.open(file)
    layers = [layer for layer in psd.descendants() if layer.kind == "type"]
    assert len(layers) == 1 and layers[0].text == "Paris 汉字 2026" + "B" * (second_font + appended)
    runs, colors = run_info(layers[0])
    wanted = [
        (6, "ArialMT"), (1, "SimSun" if second_font else "MicrosoftYaHei"),
        (1, "MicrosoftYaHei"), (6 + second_font + appended, "ArialMT")
    ]
    assert runs == wanted, (file, runs, wanted)
    assert colors[0] == colors[1] == colors[3] and colors[2] != colors[0], colors
    assert abs(colors[2][1] - 1.0) < 0.01
    return {"filename": file.name, "kind": "glyphs", "bytes": file.stat().st_size, "layers": 1, "runs": 4}

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--native", type=Path)
    parser.add_argument("--windows", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    exported = json.loads((base / "font-export.json").read_text(encoding="utf8"))
    assert set(exported) == {"op", "mapping"} and exported["op"] == "mapFonts"
    assert {r["from"]:r["to"] for r in exported["mapping"]} == rules
    results = [check(base / "font-origin.psd", "original")]
    for file in ("font-remap.psd", "font-remap.psb", "font-browser.psd"):
        results.append(check(base / file, "edited"))
    if args.windows:
        results.append(check(args.windows / "字体替换.psd", "Windows"))
    if args.native:
        for i in range(4 if args.windows else 3):
            results.append(check(args.native / f"font-{i}.psd", "return"))
    glyphs = json.loads((base / "glyph-export.json").read_text(encoding="utf8"))
    assert glyphs["mapping"] == [{"from":"ArialMT", "to":"MicrosoftYaHei", "glyphs":"字汉"}]
    for name in ("glyph-change.psd","glyph-browser.psd"):
        results.append(check_glyphs(base / name))
    if args.windows:
        results.append(check_glyphs(args.windows / "修补缺字.psd"))
    if args.native:
        root = args.native.parent
        results.append(check_glyphs(root / "control/before.psd"))
        results.append(check_glyphs(root / "input/glyph-native.psd", second_font=True))
        for name in ["native","core","browser"] + (["desktop"] if args.windows else []):
            results.append(check_glyphs(args.native / f"glyph-{name}.psd", second_font=(name=="native"), appended=True))
    if args.report:
        args.report.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf8")
    runs = sum(r["runs"] for r in results)
    print(f"{len(results)} files, {runs} font runs, locked group, partial coverage and styled spans OK")
