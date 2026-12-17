"""Inspect synthetic batch migration packages. Optionally stage fixed test names for Photoshop."""

import argparse
import hashlib
import io
import json
import logging
from pathlib import Path
import zipfile

from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
forms = {
    "HDR.psb": ("RGB", 32),
    "Lab.psdt": ("LAB", 16),
    "PDF.pdf": ("CMYK", 8),
    "Print.pdd": ("CMYK", 8),
    "RGB.psd": ("RGB", 8),
    "TIFF.tif": ("CMYK", 8),
}


def check_doc(raw, name, title, adjusted=False):
    doc = PSDImage.open(io.BytesIO(raw))
    assert doc.size == (144, 84) and (doc.color_mode.name, doc.depth) == forms[name]
    assert doc.version == (2 if name == "HDR.psb" and title == "EDIT" else 1)
    assert doc[-1].kind == "type" and doc[-1].text.strip() == title, (
        name,
        doc[-1].text,
    )
    fonts = doc[-1].resource_dict["FontSet"]
    for part in doc[-1].engine_dict["StyleRun"]["RunArray"]:
        idx = int(part["StyleSheet"]["StyleSheetData"]["Font"])
        assert fonts[idx]["Name"].value == "Arial-BoldMT"
    if title == "EDIT":
        assert 1036 in doc.image_resources
    if name == "RGB.psd":
        assert len(doc) == 4 and doc[2].kind == "vibrance"
        child = doc
        data = None
    else:
        assert len(doc) == 2 and doc[0].kind == "smartobject"
        data = doc[0].smart_object.data
        wrapper = PSDImage.open(io.BytesIO(data))
        assert 4992 in wrapper.image_resources and len(wrapper) == 2
        assert wrapper[1].kind == "pixel" and wrapper[1].visible
        assert wrapper[0].kind == "smartobject" and not wrapper[0].visible
        child = PSDImage.open(io.BytesIO(wrapper[0].smart_object.data))
        assert (
            child.size == doc.size
            and child.depth == doc.depth
            and child.color_mode == doc.color_mode
        )
        assert len(child) == 3 + (name == "HDR.psb")
        if name == "HDR.psb":
            assert (
                child[3].name == "Inverse <A>"
                and child[3].kind == "invert"
                and not child[3].visible
            )
        if doc.color_mode.name == "CMYK" and title == "EDIT":
            assert all(1039 not in d.image_resources for d in [doc, wrapper, child])
    assert child[2].kind == "vibrance"
    assert int(child[2]._data[b"vibrance"]) == (-27 if adjusted else 58)
    return data, child[2].tagged_blocks[b"vibA"].tobytes()


def check_archive(path, root, number, stage):
    with zipfile.ZipFile(path) as z:
        m = json.loads(z.read("migration.json"))
        assert m["summary"] == dict(
            inputs=7,
            copies=6,
            review=0,
            failed=1,
            embedded=0,
            typeLayers=6,
            thumbnails=6,
            atRisk=8,
            protectedAdjustments=6,
        )
        assert len(m["files"]) == 7 and len(z.namelist()) == 7 and z.testzip() is None
        assert {Path(r["source"]).name for r in m["files"]} == set(forms) | {
            "Slices.psd"
        }
        for r in m["files"]:
            name = Path(r["source"]).name
            if name == "Slices.psd":
                assert (
                    r["status"] == "failed"
                    and "output" not in r
                    and "切片" in r["error"]
                )
                continue
            assert r["status"] == "ok" and r["typeLayers"] == 1 and r["thumbnail"]
            assert bool(r.get("workingProfile")) == (forms[name][0] == "CMYK")
            raw = z.read(r["output"])
            assert (
                len(raw) == r["bytes"]
                and hashlib.sha256(raw).hexdigest() == r["sha256"]
            )
            data, tag = check_doc(raw, name, "EDIT")
            if data is not None:
                assert (
                    r["protection"]["display"]["changed"] == 0
                    and r["protection"]["remainingLayers"] == 1
                )
            key = "edge-delivery-" + str(number) + "-" + str(list(forms).index(name))
            source = key + (".psb" if name == "HDR.psb" else ".psd")
            target = key + ".psd"
            if stage is not None:
                (root / "input" / source).write_bytes(raw)
                stage.append(dict(file=source, name=name, protected=data is not None))
            elif root:
                assert (root / "input" / source).read_bytes() == raw
                saved = (root / "returned" / target).read_bytes()
                assert check_doc(saved, name, "NEXT") == (data, tag)
                revised = (root / "edited/input" / target).read_bytes()
                other, record = check_doc(revised, name, "NEXT", True)
                assert (other != data or data is None) and record != tag
                final = (root / "edited/returned" / target).read_bytes()
                assert check_doc(final, name, "DONE", True) == (other, record)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    parser = argparse.ArgumentParser()
    parser.add_argument("archives", nargs="+", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--prepare", type=Path)
    mode.add_argument("--verify", type=Path)
    opts = parser.parse_args()
    root = opts.prepare or opts.verify
    stage = [] if opts.prepare else None
    if opts.prepare:
        root.mkdir()
        (root / "input").mkdir()
    for i, path in enumerate(opts.archives):
        check_archive(path, root, i, stage)
    if opts.prepare:
        (root / "input/cases.json").write_text(json.dumps(stage, indent=2) + "\n")
    print(
        json.dumps(
            dict(
                archives=len(opts.archives),
                copies=6 * len(opts.archives),
                protected=5 * len(opts.archives),
                native=bool(opts.verify),
            )
        )
    )
