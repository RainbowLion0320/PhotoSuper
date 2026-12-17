"""Compare independent PAT/PSD/PSB planes and merged imagery before and after a Photoshop edit."""

import json
import logging
import sys
from pathlib import Path
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
from psd_tools.psd.patterns import Pattern


def lib(p):
    with p.open("rb") as f:
        f.read(10)
        return Pattern.read(f)


def norm(q):
    ch = [c for c in q.data.channels if c.is_written]
    d = ch[0].pixel_depth
    x = np.stack(
        [
            np.frombuffer(
                z.get_data(), dtype={8: "u1", 16: ">u2", 32: ">f4"}[z.pixel_depth]
            ).astype(float)
            / {8: 255, 16: 32768, 32: 1}[z.pixel_depth]
            for z in ch
        ],
        axis=1,
    )
    if x.shape[1] == 3:
        x = np.column_stack([x, np.ones(x.shape[0])])
    return x, d


def merged(d):
    z = d._record.image_data.get_data(d._record.header)
    return np.stack(
        [
            np.frombuffer(s, dtype={8: "u1", 16: ">u2", 32: ">f4"}[d.depth]).astype(
                float
            )
            / {8: 255, 16: 65535, 32: 1}[d.depth]
            for s in z[:3]
        ],
        axis=1,
    )


def inspect(f):
    d = PSDImage.open(f)
    z = d[-1].tagged_blocks.get_data(b"PtFl")
    key = z[b"Ptrn"][b"Idnt"].value.rstrip("\0")
    b = d._record.layer_and_mask_information.tagged_blocks
    all_patterns = {
        p.pattern_id: p
        for k in [b"Patt", b"Pat2", b"Pat3"]
        for p in (b.get_data(k) or [])
    }
    phase = z.get(b"phase", {})
    settings = [
        float(z.get(b"Scl ", 100)) / 100,
        float(z.get(b"Angl", 0)),
        float(phase.get(b"Hrzn", 0)),
        float(phase.get(b"Vrtc", 0)),
    ]
    return d, all_patterns[key], settings, all_patterns


def check_case(root, c, stage):
    name = Path(c["file"])
    edit = stage != "before"
    pat = lib(root / "presets" / f"{c['style']}{c['bits']}.pat")
    doc, x, p, allp = inspect(root / ("expected" if edit else "input") / name)
    ps, y, t, _ = inspect(root / "returned" / (name.stem + "-" + stage + ".psd"))
    assert doc.depth == ps.depth == c["depth"]
    assert doc.version == (2 if name.suffix == ".psb" else 1)
    assert doc.size == ps.size == (173, 121)
    assert len(doc) == len(ps) == 2
    assert np.allclose(
        p, c["after" if edit else "before"], atol=1e-7, rtol=0
    ) and np.allclose(t, p, atol=1e-7, rtol=0)
    assert pat.tobytes() == allp[pat.pattern_id].tobytes(), name
    native = edit and c["depth"] != c["bits"]
    assert len(allp) == (2 if native else 1)
    assert (x.pattern_id != pat.pattern_id) == native
    assert (y.pattern_id != pat.pattern_id) == native
    if stage == "app":
        assert x.pattern_id == y.pattern_id
    a, d = norm(x)
    b, h = norm(y)
    assert d == h == (c["depth"] if native else c["bits"])
    assert a.shape == b.shape == (650, 4)
    # Photoshop extends hidden color into transparent texels on edit.
    # Check every alpha, and every RGB value that contributes to a pixel.
    err = np.abs(a - b)
    err[b[:, 3] == 0, :3] = 0
    peak = float(err.max())
    assert peak <= (1.2e-7 if d == 32 else 0), (name, stage, peak)
    comp = np.abs(merged(doc) - merged(ps)) * 255
    peak_img = float(comp.max())
    mae = float(comp.mean())
    assert np.isfinite(comp).all() and peak_img <= 2 and mae <= 0.05, (
        name,
        stage,
        peak_img,
        mae,
    )
    return dict(
        file=name.name,
        stage=stage,
        presetDepth=d,
        converted=native,
        planePeak=peak,
        mergedPeak=peak_img,
        mae=mae,
        samples=comp.size,
    )


def main(root):
    cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf-8"))
    assert len({c["file"] for c in cases}) == len(cases) == 76
    data = [check_case(root, c, s) for c in cases for s in ["before", "after", "app"]]
    summary = dict(
        documents=len(cases),
        comparisons=len(data),
        conversions=sum(x["converted"] for x in data if x["stage"] == "after"),
        samples=sum(x["samples"] for x in data),
        planePeak=max(x["planePeak"] for x in data),
        mae=float(np.mean([x["mae"] for x in data])),
        mergedPeak=max(x["mergedPeak"] for x in data),
    )
    print(json.dumps(summary))
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, results=data), indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
