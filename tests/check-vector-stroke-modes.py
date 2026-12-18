"""Compare vector stroke modes to Photoshop, including raw HDR and hidden color."""

from pathlib import Path
import json, sys
from psd_tools import PSDImage

root = Path(sys.argv[1])
cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf8"))
assert len(cases) == len(set(c["file"] for c in cases)) == 14
# Photoshop shortens some descriptor enum names when saving.
alternate = dict(
    zip(
        "linearBurn darkerColor linearDodge lighterColor vividLight linearLight pinLight hardMix blendSubtraction blendDivide".split(),
        "lbrn dkCl lddg lgCl vLit lLit pLit hMix fsub fdiv".split(),
    )
)


def read(file, row):
    d = PSDImage.open(file)
    modes = row["modes"]
    assert d.size == (256, 2048) and d.depth == row["depth"]
    assert len(d) == 4 * len(modes) + 1
    assert len(set(modes)) == (6 if d.depth == 32 else 27)
    ids = []
    for i, l in enumerate(d[1:]):
        m = modes[i // 4]
        assert (
            l.name == m + "-" + str(i % 4) and l.kind == "shape" and l.has_vector_mask()
        )
        stroke = l.stroke
        assert stroke and stroke.enabled
        value = stroke._data[b"strokeStyleBlendMode"].enum.decode("ascii")
        if file.parent.name == "input":
            assert stroke.blend_mode.name.lower().replace("_", " ") == m
        ids.append(alternate.get(value, value))
    planes = d._record.image_data.get_data(d._record.header)
    assert len(planes) == (3 if row["mode"] == "RGB" else 1) + (row["bg"] == "clear")
    stride = 256 * 64 * (d.depth // 8)
    for ch in planes:
        assert len(ch) == 32 * stride
        assert ch[:stride] * len(modes) == ch[: stride * len(modes)], (
            file,
            "stroke blended a second time",
        )
    return ids, planes


n = 0
samples = 0
for row in cases:
    name = row["file"]
    keys, rgba = read(root / "input" / name, row)
    for group in ["rebuilt", "returned"]:
        other, colors = read(root / group / name, row)
        assert other == keys, (name, group, "stroke mode")
        assert colors == rgba, (name, group, "composite")
    n += len(keys)
    samples += sum(len(p) * 8 // row["depth"] for p in rgba)
assert n == 1344 and samples == 23592960
print(
    n,
    "stroke modes, opacity and fill combinations,",
    samples,
    "identical channel samples",
)
