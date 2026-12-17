"""Read all XML properties independently, then verify IIM and TIFF with ExifTool."""

import json
import os
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

if not __debug__:
    raise RuntimeError("Enable assertions")
TYPES.pop(1074, None)
root = Path(sys.argv[1])
binary = sys.argv[2:] or ["exiftool"]
total = 0
report = []
stamps = {}


def compare(path, case, desc, schema, ns, native):
    global total
    for key, (_, tag, kind, *_) in schema.items():
        expected = case["fields"][key]
        nodes = desc.findall(".//" + tag, ns)
        assert len(nodes) == 1, (path, key, len(nodes))
        node = nodes[0]
        if kind == "alt":
            langs = {
                item.get("{" + ns["xml"] + "}lang"): item.text
                for item in node.findall("rdf:Alt/rdf:li", ns)
            }
            target = {"x-default": expected, **case["localized"][key]}
            fallback = langs.pop("x-photosup", None)
            assert fallback is None or fallback == expected, (path, key, "fallback")
            assert langs == target, (path, key, langs, target)
        elif kind in ("bag", "seq"):
            values = [
                elt.text for elt in node.findall("rdf:" + kind.title() + "/rdf:li", ns)
            ]
            assert values == expected, (path, key, values, expected)
        elif key in ("modifiedAt", "metadataDate"):
            token = path.name, key
            if native:
                assert node.text and "T" in node.text
                stamps[token] = node.text
            elif path.parent.name == "edited":
                assert node.text == stamps[token], (path, key)
            else:
                assert node.text == expected, (path, key)
        else:
            if native and key == "headline":
                expected = case["headline"]
            actual = node.text
            if kind == "boolean":
                actual = {"True": True, "False": False}[actual]
            if kind in ("rating", "urgency"):
                actual = int(actual)
            assert actual == expected, (path, key, actual, expected)
        total += 1


for name, returned in (("input", "returned"), ("edited", "second")):
    data = json.loads((root / (name + ".json")).read_bytes())
    schema, ns, tests = data["schema"], data["namespaces"], data["tests"]
    assert len(schema) == 50 and len(tests) == 6
    paths = [root / d / case["file"] for d in (name, returned) for case in tests]
    tags = json.loads(
        subprocess.check_output(
            binary
            + [
                "-q",
                "-G1",
                "-j",
                "-s",
                "-n",
                "-a",
                "-Validate",
                "-Error",
                "-Artist",
                "-Creator",
                "-By-line",
                "-IPTCDigest",
                "-CurrentIPTCDigest",
                "-GPS*",
                *map(str, paths),
            ],
            env={**os.environ, "LC_ALL": "C"},
        )
    )
    assert len(tags) == len(paths)
    for i, (path, t) in enumerate(zip(paths, tags)):
        native = path.parent.name == returned
        case = tests[i % 6]
        psd = PSDImage.open(path)
        assert psd.version == (2 if path.suffix == ".psb" else 1)
        assert psd.size == (137, 83)
        if native or name == "edited":
            assert psd[-1].name == (
                "Adobe info layer" if name == "input" else "Edited information"
            )
        xml = ET.fromstring(psd.image_resources.get_data(1060))
        compare(path, case, xml, schema, ns, native)
        authors = case["fields"]["authors"]
        assert "ExifTool:Error" not in t and t["ExifTool:Validate"].split()[0] == "0", (
            path,
            t,
        )
        if path.parent.name == "input":
            assert t["ExifTool:Validate"] == "0 0 0"
        assert t["IFD0:Artist"] == authors[0]
        assert t["XMP-dc:Creator"] == authors
        assert t["IPTC:By-line"] == (authors[0] if native else authors)
        assert t["Photoshop:IPTCDigest"] == t["File:CurrentIPTCDigest"]
        if case["gps"]:
            for k, v in case["gps"].items():
                assert abs(t["Composite:GPS" + k.title()] - v) < 1e-6, (path, k, t)
        else:
            assert not any("GPS" in k for k in t), path
            assert not any(
                "GPS" in elt.tag or any("GPS" in k for k in elt.attrib)
                for elt in xml.iter()
            ), path
        report.append(
            dict(
                file=path.relative_to(root).as_posix(),
                creators=len(authors),
                gps=bool(case["gps"]),
                exiftool=t["ExifTool:Validate"],
            )
        )
assert len(report) == 24 and total == 1200
(root / "verified.json").write_text(
    json.dumps({"fields": total, "files": report}, indent=2), encoding="utf8"
)
print(
    len(report),
    "documents,",
    total,
    "properties, creator sequences, language alternatives, digests, GPS and removal verified",
)
