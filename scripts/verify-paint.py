"""Independent Photoshop channel readback for paint-roundtrip.js and area-roundtrip.js."""
from hashlib import sha256
from math import cos, sin, radians
from psd_tools.constants import Tag, BlendMode
import json
import logging
from pathlib import Path
import sys
import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def gradient(source, target, edited, header):
    assert target.kind == 'gradientfill' and target.name == 'Ramp'
    assert target.blend_mode == BlendMode.SOFT_LIGHT and target.opacity == 156
    g = target._record.tagged_blocks.get_data(Tag.GRADIENT_FILL_SETTING)
    style = source['style']
    assert g[b'Type'].enum == {'linear': b'Lnr ', 'angle': b'Angl', 'radial': b'Rdl ',
                               'reflected': b'Rflc', 'diamond': b'Dmnd'}[style]
    w, h = edited.size
    t = radians(g[b'Angl'].value)
    x = (.5 + g[b'Ofst'][b'Hrzn'].value / 100) * w
    y = (.5 + g[b'Ofst'][b'Vrtc'].value / 100) * h
    r = min(w / abs(cos(t)), h / abs(sin(t))) * g[b'Scl '].value / 200
    dx, dy = r * cos(t), -r * sin(t)
    line = [x-dx, y-dy] if style == 'linear' else [x, y]
    line.extend([x+dx, y+dy])
    assert max(abs(a-b) for a, b in zip(source['line'], line)) < 1.e-5, 'gradient endpoints'
    assert len(g[b'Grad'][b'Clrs']) == 3 and len(g[b'Grad'][b'Trns']) == 4
    assert g[b'Grad'][b'Clrs'][1][b'Mdpn'].value == 26
    assert g[b'Grad'][b'Trns'][2][b'Opct'].value == 25
    for channel, info in zip(target._channels, target._record.channel_info):
        if info.id != -2:
            continue
        data = channel.get_data(w, h, header.depth, header.version)
        vec = np.frombuffer(data, dtype={8: 'u1', 16: '>u2', 32: '>f4'}[header.depth])
        if header.depth == 16:
            vec = np.rint(vec / 257)
        if header.depth == 32:
            vec = np.rint(vec * 255)
        assert sha256(vec.astype('u1').tobytes()).hexdigest() == source['mask'], 'mask precision'
        return
    raise AssertionError('missing gradient mask')


def inspect(source, folder):
    if "error" in source:
        raise ValueError(source["error"])
    name = source["name"]
    assert Path(name).name == name
    original = PSDImage.open(source["file"])
    edited = PSDImage.open(folder / name)
    a, b = original._record.header, edited._record.header
    assert original.size == edited.size
    assert (a.version, a.color_mode, a.depth) == (b.version, b.color_mode, b.depth)
    before, after = list(original.descendants()), list(edited.descendants())
    assert len(edited._record.image_data.get_data(b)) == edited.channels
    if source["fixed"]:
        assert not after
        return {"fixed": True, "ok": True}
    assert len(after) == max(1, len(before)) + 1
    planes = 0
    for old, new in zip(before, after):
        assert old.layer_id == new.layer_id and old.kind == new.kind and old.name == new.name
        assert len(old._channels) == len(new._channels)
        for l, r in zip(old._channels, new._channels):
            assert (l.compression, l.data) == (r.compression, r.data)
            planes += 1
    target = after[-1]
    if "mask" in source:
        gradient(source, target, edited, b)
        return {"ok": True, "planes": planes, "gradient": True, "high": b.depth > 8}
    assert target.kind == 'pixel' and target.name == 'Touchup'
    plane = np.zeros((edited.height, edited.width), dtype='uint8')
    for data, info in zip(target._channels, target._record.channel_info):
        if info.id != -1:
            continue
        buf = data.get_data(target.width, target.height, b.depth, b.version)
        vec = np.frombuffer(buf, dtype={8: 'u1', 16: '>u2', 32: '>f4'}[b.depth])
        if b.depth == 16:
            vec = np.rint(vec / 257)
        if b.depth == 32:
            vec = np.rint(vec * 255)
        plane[target.top:target.bottom, target.left:target.right] = vec.reshape(target.height, target.width)
    assert sha256(plane.tobytes()).hexdigest() == source['alpha'], 'painted coverage'
    return {"ok": True, "planes": planes, "alpha": True, "high": b.depth > 8}


def main():
    if not __debug__:
        raise RuntimeError('Run with assertions enabled')
    folder, manifest = map(Path, sys.argv[1:])
    for line in manifest.read_text().splitlines():
        source = json.loads(line)
        try:
            result = inspect(source, folder)
        except Exception as e:
            result = {"error": str(e) or repr(e)}
        print(json.dumps({"file": source["file"], **result}))


if __name__ == '__main__':
    main()
