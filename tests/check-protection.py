"""Audit raw adjustment tags and parent composite samples across both hosts."""

import io
import json
import logging
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
tags = {
    "vibrance": b"vibA",
    "invert": b"nvrt",
    "posterize": b"post",
    "threshold": b"thrs",
    "gradient map": b"grdm",
    "hue/saturation": b"hue2",
    "color balance": b"blnc",
    "black & white": b"blwh",
    "photo filter": b"phfl",
    "channel mixer": b"mixr",
    "color lookup": b"clrL",
    "selective color": b"selc",
    "exposure": b"expA",
}


def pixels(d):
    planes = d._record.image_data.get_data(d._record.header)
    raw = np.frombuffer(b"".join(planes), {8: "u1", 16: ">u2", 32: ">f4"}[d.depth])
    assert raw.size == d.width * d.height * d.channels and np.isfinite(raw).all()
    return raw.astype(float) * {8: 1, 16: 1 / 257, 32: 255}[d.depth]


def tag(doc, row):
    layer = doc[1]
    assert layer.kind != "pixel" and layer.layer_id == row["id"]
    return layer.tagged_blocks[tags[row["kind"]]].tobytes()


def inspect(path, row, edited, native):
    d = PSDImage.open(path)
    assert d.version == (2 if path.suffix == ".psb" else 1)
    assert d.size == (96, 60) and d.depth == row["depth"]
    assert d.color_mode.name.lower() == row["mode"].lower()
    assert len(d) == (2 if row["live"] else 1), path
    if row["live"]:
        assert d[1].kind == "pixel" and d[1].name == "Badge"
        assert d[0].opacity == 255
    assert d[-1].opacity == (
        (209 if edited else 163) if native else (163 if edited else 255)
    ), (path, d[-1].opacity)
    assert d[0].kind == "smartobject" and "PhotoSuper" in d[0].name
    data = d[0].smart_object.data
    preview = PSDImage.open(io.BytesIO(data))
    assert (
        len(preview) == 2
        and preview[0].kind == "smartobject"
        and not preview[0].visible
    )
    assert preview[1].visible and preview[1].kind == "pixel"
    child = PSDImage.open(io.BytesIO(preview[0].smart_object.data))
    assert (child.size, child.depth, child.color_mode) == (
        d.size,
        d.depth,
        d.color_mode,
    )
    assert len(child) == 2 and child[0].kind == "pixel"
    assert child[1].name == ("Revised " if edited else "Sample ") + row["kind"]
    assert child[1].opacity == (186 if edited else 255)
    return data, tag(child, row), pixels(d)


def check(root, source):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == 98 and sum(r["live"] for r in rows) == 49
    assert {r["kind"] for r in rows} == set(tags)
    comparisons = []
    transformed = []
    count = 0
    for row in rows:
        filename = Path(row["file"])
        original = PSDImage.open(source / "input" / row["source"])
        previous = tag(original, row)
        for edited in [False, True]:
            folder = root / "edited" if edited else root
            data, record, reference = inspect(
                folder / "input" / filename, row, edited, False
            )
            assert (record != previous) == (edited and row["kind"] != "invert"), (
                filename
            )
            for name in ["returned", "native"]:
                stored = folder / name / filename.with_suffix(".psd")
                other, restored, values = inspect(stored, row, edited, name == "native")
                assert data == other and record == restored, stored
                count += 1
                if name == "native":
                    assert not np.array_equal(values, reference), stored
                    if not row["live"]:
                        for kind in ["rotated", "restored"]:
                            path = folder / kind / filename.with_suffix(".psd")
                            other, inside, actual = inspect(path, row, edited, True)
                            assert data == other and record == inside, path
                            count += 1
                            expected = values.reshape(-1, 60, 96)
                            if kind == "rotated":
                                expected = expected[:, ::-1, ::-1]
                            error = abs(actual - expected.ravel())
                            transformed.append(
                                (row["depth"], float(error.max()), path.name, kind)
                            )
                    continue
                e = abs(reference - values)
                assert e.max() <= {8: 1, 16: 0.025, 32: 0.001}[row["depth"]], (
                    stored,
                    e.max(),
                )
                comparisons.append(
                    dict(
                        edited=edited,
                        depth=row["depth"],
                        samples=e.size,
                        peak=float(e.max()),
                        total=float(e.sum()),
                    )
                )
    result = {
        "documents": len(rows),
        "psb": sum(r["psb"] for r in rows),
        "byteIdenticalEmbeddings": count,
        "transformSaves": len(transformed),
        "transformPeak": {
            n: max(d[1] for d in transformed if d[0] == n) for n in [8, 16, 32]
        },
        "adjustments": len(tags),
    }
    for edited in [False, True]:
        series = {}
        for depth in [8, 16, 32]:
            group = [
                p for p in comparisons if p["edited"] == edited and p["depth"] == depth
            ]
            n = sum(p["samples"] for p in group)
            series[depth] = dict(
                files=len(group),
                samples=n,
                peak=max(p["peak"] for p in group),
                mean=sum(p["total"] for p in group) / n,
            )
        result["second" if edited else "first"] = series
    assert len(transformed) == 196 and count == 588
    for depth, peak, path, kind in transformed:
        assert peak <= {8: 1, 16: 0.025, 32: 0.001}[depth], (path, kind, peak)
    (root / "verified.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))


def compare_versions(root):
    rows = json.loads((root / "input/cases.json").read_text())
    assert len(rows) == 8 and sum(r["psb"] for r in rows) == 4
    deltas = []
    for r in rows:
        original = PSDImage.open(root / "input" / r["filename"])
        data = original[0].smart_object.data
        wrapper = PSDImage.open(io.BytesIO(data))
        assert len(wrapper) == r["previews"] + 1 and not wrapper[0].visible
        source = PSDImage.open(io.BytesIO(wrapper[0].smart_object.data))
        assert tags[r["kind"]] in source[1].tagged_blocks
        for i in range(4):
            name = r["stem"] + "-" + str(i) + ".psd"
            a = PSDImage.open(root / "reference" / name)
            b = PSDImage.open(root / "returned" / name)
            assert (
                len(b) == 2 and b[0].kind == "smartobject" and b[1].visible == (i != 1)
            )
            assert b[0].smart_object.data == data, name
            diff = abs(pixels(a) - pixels(b))
            assert diff.max() <= {8: 1, 16: 0.025, 32: 0.001}[b.depth], (
                name,
                diff.max(),
            )
            deltas.append(diff)
    stats = {
        "documents": len(rows),
        "comps": len(deltas),
        "samples": sum(d.size for d in deltas),
        "peak": max(float(d.max()) for d in deltas),
        "mean": float(np.concatenate(deltas).mean()),
    }
    (root / "verified.json").write_text(json.dumps(stats, indent=2) + "\n")
    print(json.dumps(stats))


if __name__ == "__main__":
    check(Path(sys.argv[1]), Path(sys.argv[2]))
    if len(sys.argv) > 3:
        compare_versions(Path(sys.argv[3]))
