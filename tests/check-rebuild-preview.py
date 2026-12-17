"""Independent PSD and PSB verification for tests/rebuild-preview.js."""

from pathlib import Path
import sys

import numpy as np
from tone_check import PSDImage


def merged(doc):
    raw = doc._record.image_data.get_data(doc._record.header)
    return np.stack([np.frombuffer(p, dtype=np.uint8) for p in raw[:3]], axis=-1).reshape(
        doc.height, doc.width, 3
    )


def layers(doc):
    return [(l.name, l.kind, l.visible, l.bbox) for l in doc.descendants()]


def check(root):
    files = sorted((root / "input").glob("*.ps*"))
    assert len(files) == 8
    total = hosts = 0
    for path in files:
        src = PSDImage.open(root / "original" / path.name)
        d = PSDImage.open(path)
        assert src.version == d.version == (2 if path.suffix == ".psb" else 1)
        assert src.size == d.size == (480, 320) and src.depth == d.depth == 8
        assert len(layers(d)) == 7 and layers(d) == layers(src)
        assert not d[-1].visible and d[-1].name == "Hidden"
        meta = d.image_resources.get_data(1057)
        assert meta.has_composite and meta.writer == "Preview test"
        for a, b in zip(src.descendants(), d.descendants()):
            assert [v.id for v in a._record.channel_info] == [v.id for v in b._record.channel_info]
            assert [c.data for c in a._channels] == [c.data for c in b._channels]
        p = merged(d)
        assert not np.array_equal(p, merged(src))
        for x, y, expected in [
            (0, 0, [19, 43, 61]),
            (240, 120, [255, 216, 135]),
            (0, 250, [41, 136, 125]),
            (225, 217, [247, 210, 172]),
        ]:
            assert p[y, x].tolist() == expected, (path, x, y)
        total += p.size
        if "--host" in sys.argv:
            # The reopen script saves the returned PSB fixtures as PSD.
            host = PSDImage.open(root / "returned" / (path.stem + ".psd"))
            assert layers(host) == layers(d)
            assert host.image_resources.get_data(1057).writer == "Adobe Photoshop"
            assert np.array_equal(p, merged(host)), path
            hosts += 1
    if "--browser" in sys.argv:
        a = PSDImage.open(root / "browser.psd")
        b = PSDImage.open(root / "input" / "solid.psd")
        assert layers(a) == layers(b) and np.array_equal(merged(a), merged(b))
        print("browser output checked")
    print(len(files), "rebuilt files,", hosts, "Photoshop returns,", total, "RGB values")


def native_planes(doc):
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]
    raw = doc._record.image_data.get_data(doc._record.header)
    return np.stack([np.frombuffer(p, dtype=dtype) for p in raw]).astype("float64")


def check_native(root):
    files = sorted((root / "input").glob("*.ps*"))
    assert len(files) == 20
    total = hosts = 0
    host_max = {8: 0, 16: 0, 32: 0}
    for path in files:
        src = PSDImage.open(root / "original" / path.name)
        expected = PSDImage.open(root / "expected" / path.name)
        d = PSDImage.open(path)
        assert src.version == d.version == (2 if path.suffix == ".psb" else 1)
        assert src.size == d.size == (47, 25)
        assert src.depth == d.depth == expected.depth
        assert src.color_mode == d.color_mode == expected.color_mode
        assert len(layers(d)) == 2 and layers(src) == layers(d) == layers(expected)
        for a, b in zip(src.descendants(), d.descendants()):
            assert [v.id for v in a._record.channel_info] == [v.id for v in b._record.channel_info]
            assert [c.data for c in a._channels] == [c.data for c in b._channels]
        p = native_planes(d)
        assert not np.array_equal(p, native_planes(src))
        # The generated reference is pre-quantization. Layers in the input
        # have already been rounded to their native storage precision.
        assert np.abs(p - native_planes(expected)).max() <= {8: 0, 16: 1, 32: 1e-7}[d.depth]
        total += p.size
        if "--host" in sys.argv:
            host = PSDImage.open(root / "returned" / (path.stem + ".psd"))
            assert host.image_resources.get_data(1057).writer == "Adobe Photoshop"
            assert (host.color_mode, host.depth, host.size) == (d.color_mode, d.depth, d.size)
            assert layers(host) == layers(d)
            out = native_planes(host)
            assert out.shape == p.shape
            error = float(np.abs(p - out).max())
            assert error <= (1e-7 if d.depth == 32 else 0), (path, error)
            host_max[d.depth] = max(host_max[d.depth], error)
            hosts += 1
    print(len(files), "native files,", hosts, "Photoshop returns,", total, "channel values")
    if hosts:
        print("Maximum difference by depth", host_max)


if __name__ == "__main__":
    (check_native if "--native" in sys.argv else check)(Path(sys.argv[1]))
