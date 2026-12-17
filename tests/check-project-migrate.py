"""Read PhotoSuper migration packages with Python ZIP64 + an independent PSD reader."""

import argparse
import json
import hashlib
from pathlib import Path, PurePosixPath
import zipfile
from psd_tools import PSDImage

MIB = 1024 * 1024


def hashed(file):
    h = hashlib.sha256()
    while data := file.read(4 * MIB):
        h.update(data)
    return h.hexdigest()


def head(file):
    def field():
        length = int.from_bytes(file.read(4), "big")
        assert length < 32 * MIB
        data = file.read(length)
        assert len(data) == length
        return data

    header = file.read(26)
    assert header[:6] == b"8BPS\x00\x02"
    colors = field()
    resources = field()
    return header, colors, resources


def verify_large(src, file, row):
    assert row["status"] == "review" and row["check"] == "indexed"
    assert row["bytes"] > 2**32
    with src.open("rb") as before:
        h, col, old = head(before)
        h2, col2, new = head(file)
        assert (h, col) == (h2, col2)
        if row.get("thumbnail"):
            assert b"8BIM\x04\x0c" in new and old in new and old != new
        else:
            assert old == new
        start = before.tell()
        while block := before.read(4 * MIB):
            assert block == file.read(len(block))
        assert not file.read(1)
        return before.tell() - start


def verify_fixture(doc, row, root, returned=False):
    assert row["typeLayers"] == 1 and row["embedded"] == 2
    assert sorted([f["instances"] for f in row["links"]]) == [1, 2]
    assert all(f["byFolder"] and f["status"] == "embedded" for f in row["links"])
    assert len(doc) == 5 and doc[-1].kind == "type"
    t = doc[-1]
    assert t.text.strip() == ("AlphaB" if returned else "Alpha")
    fonts = t.resource_dict["FontSet"]
    for part in t.engine_dict["StyleRun"]["RunArray"]:
        index = int(part["StyleSheet"]["StyleSheetData"]["Font"])
        assert fonts[index]["Name"].value == "Arial-BoldMT"
    instances = [l for l in doc if l.kind == "smartobject"]
    assert sorted(l.left for l in instances) == [20, 64, 114]
    ids = set()
    for layer in instances:
        if layer.left == 114:
            assert layer.has_mask() and layer.mask.bbox == (117, 22, 135, 35)
        obj = layer.smart_object
        area = "AreaB" if layer.left == 64 else "AreaA"
        expected = root / "Moving" / area / "Assets" / "Art.psd"
        assert obj.kind == "data" and obj.data == expected.read_bytes()
        ids.add(obj.unique_id)
    assert len(ids) == 2


def run(args):
    counters = dict(copies=0, large_bytes=0, layers=0, sha256=0)
    with zipfile.ZipFile(args.archive) as z:
        info = z.infolist()
        report = json.loads(z.read("migration.json"))
        assert report["schema"] == "PhotoSuper.migration/1"
        s = report["summary"]
        rows = [r for r in report["files"] if r["status"] != "failed"]
        assert (
            len(info)
            == len({f.filename.casefold() for f in info})
            == s["copies"] + 1
            == len(rows) + 1
        )
        assert len(report["files"]) == s["failed"] + len(rows)
        assert s["review"] == sum(r["status"] == "review" for r in rows)
        assert [i.filename for i in info] == [r["output"] for r in rows] + [
            "migration.json"
        ]
        if args.large:
            assert info[-1].header_offset > 2**32
        for row in rows:
            path = PurePosixPath(row["output"])
            assert path.parts[0] == "Projects" and ".." not in path.parts
            entry = z.getinfo(row["output"])
            assert entry.file_size == row["bytes"] and entry.flag_bits & 0x800
            assert path.suffix.upper() == "." + row["format"]
            with z.open(entry) as f:
                assert hashed(f) == row["sha256"]
                counters["sha256"] += 1
            with z.open(entry) as f:
                if entry.file_size > 2**32:
                    assert args.large and entry.extract_version >= 45
                    counters["large_bytes"] += verify_large(args.large, f, row)
                else:
                    doc = PSDImage.open(f)
                    assert (doc.width, doc.height, doc.depth) == (
                        row["width"],
                        row["height"],
                        row["depth"],
                    )
                    assert doc._record.header.version == (
                        2 if row["format"] == "PSB" else 1
                    )
                    if row.get("thumbnail"):
                        assert doc.thumbnail().width > 0
                    layers = list(doc.descendants())
                    counters["layers"] += len(layers)
                    if args.fixture:
                        verify_fixture(doc, row, args.fixture)
                        if args.adobe:
                            verify_fixture(
                                PSDImage.open(
                                    args.adobe
                                    / (
                                        path.stem
                                        + "-"
                                        + str(counters["copies"] + 1)
                                        + ".psd"
                                    )
                                ),
                                row,
                                args.fixture,
                                True,
                            )
            counters["copies"] += 1
        if args.fixture:
            assert s == dict(
                inputs=6,
                copies=7,
                failed=1,
                review=0,
                embedded=14,
                typeLayers=7,
                thumbnails=7,
            )
            assert sum(1 for row in rows if row.get("attachment")) == 1
            assert sum(1 for row in rows if row.get("pages") == 2) == 4
        if args.large:
            assert counters["large_bytes"] > 2**33
    if args.receipt:
        receipt = json.loads(args.receipt.read_text(encoding="utf-8-sig"))
        assert receipt["summary"] == s and receipt["files"] == report["files"]
        assert receipt["bytes"] == args.archive.stat().st_size
        with args.archive.open("rb") as f:
            assert hashed(f) == receipt["sha256"]
    print(json.dumps(counters))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--large", type=Path)
    parser.add_argument("--fixture", type=Path)
    parser.add_argument("--adobe", type=Path)
    run(parser.parse_args())
