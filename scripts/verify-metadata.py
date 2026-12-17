"""Cross-read XMP and IIM with ExifTool, then verify pixels with psd-tools."""
import json
import logging
from pathlib import Path
import subprocess
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
FIELDS = {
    'XMP-dc:Title': '档案 · 蓝',
    'XMP-dc:Title-en': 'Blue Archive',
    'XMP-dc:Subject': ['Blue', '影像'],
    'XMP-xmp:Rating': 4,
    'XMP-photoshop:Credit': 'PhotoSuper',
    'IPTC:ObjectName': '档案 · 蓝',
    'IPTC:Keywords': ['Blue', '影像'],
    'IPTC:Credit': 'PhotoSuper',
}


def verify(row, root, info):
    assert row.get("ok"), row.get("error")
    assert Path(row["name"]).name == row["name"]
    tags = info[row["name"]]
    for k, v in FIELDS.items():
        assert tags.get(k) == v, (k, tags.get(k), v)
    assert tags['Photoshop:IPTCDigest'] == tags['File:CurrentIPTCDigest']
    a = PSDImage.open(row['file'])
    b = PSDImage.open(root / row["name"])
    assert (a.size, a.version, a.color_mode, a.depth) == (b.size, b.version, b.color_mode, b.depth)
    assert a._record.image_data.data == b._record.image_data.data
    preview = True
    try:
        assert len(b._record.image_data.get_data(b._record.header)) == b.channels
    except ValueError as e:
        try:
            a._record.image_data.get_data(a._record.header)
        except ValueError as original_error:
            assert str(e) == str(original_error)
            preview = False
        else:
            raise
    original, updated = list(a.descendants()), list(b.descendants())
    assert len(original) == len(updated)
    channels = 0
    for old, new in zip(original, updated):
        assert (old.name, old.kind, old.layer_id) == (new.name, new.kind, new.layer_id)
        assert [(p.compression, p.data) for p in old._channels] == [(p.compression, p.data) for p in new._channels]
        channels += len(old._channels)
    for k in a.image_resources:
        if k not in (1028, 1060, 1061):
            assert a.image_resources[k].data == b.image_resources[k].data, k
    return {"ok": True, "preview": preview, "layers": len(original), "planes": channels, "high": b.depth > 8, "large": b.version == 2}


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    root, manifest = map(Path, sys.argv[1:3])
    binary = sys.argv[3:] or ['exiftool']
    data = subprocess.run(binary + ['-G1', '-a', '-j', '-n', '-ext', 'psd', '-ext', 'psb'] +
                          ['-' + k for k in FIELDS] + ['-Photoshop:IPTCDigest', '-CurrentIPTCDigest',
                                                        str(root.resolve())],
                          stdout=subprocess.PIPE, check=True)
    info = {Path(r['SourceFile']).name: r for r in json.loads(data.stdout)}
    for line in manifest.read_text().splitlines():
        row = json.loads(line)
        try:
            result = verify(row, root, info)
        except Exception as error:
            result = {"error": str(error) or type(error).__name__}
        print(json.dumps({"file": row["file"], **result}))
