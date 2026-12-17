"""Parse ATN framing independently, decode Action Manager descriptors with
psd-tools and check the layered application results without running events.
"""
from io import BytesIO
from pathlib import Path
import hashlib
import json
import logging
import struct
import sys

from psd_tools import PSDImage
from unittest.mock import patch
from psd_tools.psd.descriptor import Descriptor, Class, TYPES, OSType


# Photoshop actions include the desired class before the numeric argument
# of an index or identifier reference. The PSD reader expects only a number.
class NumericActionReference:
    @classmethod
    def read(cls, f):
        target = Class.read(f)
        return target, struct.unpack(">I", f.read(4))[0]


@patch.dict(TYPES, {OSType.INDEX: NumericActionReference,
                    OSType.IDENTIFIER: NumericActionReference})
def descriptor_at(f):
    return Descriptor.read(f)

logging.disable(logging.CRITICAL)


def parse(data):
    f = BytesIO(data)

    def read(n):
        v = f.read(n)
        assert len(v) == n
        return v

    def uint():
        return struct.unpack(">I", read(4))[0]

    def unicode():
        return read(uint() * 2).decode("utf-16-be").removesuffix("\0")

    assert uint() == 16
    group = unicode()
    read(1)
    actions = []
    for _ in range(uint()):
        read(6)
        name = unicode()
        read(1)
        events = []
        for _ in range(uint()):
            expanded, enabled, dialog, mode = read(4)
            kind = read(4)
            assert kind in (b"TEXT", b"long")
            event = read(4 if kind == b"long" else uint()).decode("latin-1")
            read(uint())
            flag = uint()
            assert flag in (0, 0xFFFFFFFF)
            descriptor = descriptor_at(f) if flag else None
            events.append((event, enabled, dialog, descriptor))
        actions.append((name, events))
    return group, actions, len(data) - f.tell()


def verify(row, directory):
    filename = row["digest"] + ".atn"
    assert filename == Path(filename).name
    data = (directory / filename).read_bytes()
    assert hashlib.sha256(data).hexdigest() == row["digest"]
    group, actions, trailing = parse(data)
    assert (group, len(actions), trailing) == (row["name"], len(row["actions"]), row["trailing"])
    descriptors = 0
    outputs = 0
    for (name, events), stats in zip(actions, row["actions"]):
        assert name == stats["name"]
        assert len(events) == stats["steps"]
        assert sum(bool(e[1]) for e in events) == stats["enabled"]
        descriptors += sum(e[-1] is not None for e in events)
        for sample in stats.get("trials", []):
            if "output" not in sample:
                continue
            assert not stats["blocked"] and not stats["prompts"]
            assert sample["output"] == Path(sample["output"]).name
            doc = PSDImage.open(directory / sample["output"])
            assert doc.size == (sample["width"], sample["height"])
            assert len(list(doc.descendants())) == sample["layers"]
            assert len(doc._record.image_data.get_data(doc._record.header)) == doc.channels
            outputs += 1
    return {"ok": True, "descriptors": descriptors, "outputs": outputs}


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    directory, report = map(Path, sys.argv[1:])
    for line in report.read_text().splitlines():
        row = json.loads(line)
        try:
            verdict = verify(row, directory)
        except Exception as exc:
            verdict = {"error": repr(exc)}
        print(json.dumps(dict(file=row["file"], **verdict)))
