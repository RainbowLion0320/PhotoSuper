"""Build planar-noise controls independently, then verify PSD mask reveal and recoloring."""

import argparse
import json
import logging
import math
from pathlib import Path
import subprocess

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("root", type=Path)
parser.add_argument(
    "--returned", action="store_true", help="Also read Photoshop copies"
)
args = parser.parse_args()
root = args.root
source = root / "input"


def draw(source, size, seed, skip, background):
    h, w = source.shape[:2]
    cols, rows = w // size + 1, math.ceil(h / size)
    minimum = 1 if size < 5 else 4 if size < 20 else 64

    def number():
        nonlocal seed
        seed = (214013 * seed + 2531011) & 0x7FFFFFFF
        return seed >> 16

    for _ in range(skip):
        number()

    def site(x, y):
        return min(w - 1, x + number() % size), min(h - 1, y + number() % size)

    points = []
    for y in range(0, h, size):
        for x in range(0, w + 1, size):
            a = site(x, y)
            b = site(x, y)
            while y + size <= h and math.dist(a, b) ** 2 < minimum:
                b = site(x, y)
            points.extend((a, b))
    ink = source[tuple(np.array(points).T[::-1])].copy()
    for c in range(3):
        for i in range(2 * cols * (rows + 1)):
            delta = number() % 64 - number() % 64
            if i < len(points):
                ink[i, c] = np.clip(ink[i, c] + delta, 0, 255)
    # Independently rank all centers within the maximum dot radius.
    pixels = np.empty_like(source)
    bins = [[[] for x in range(w)] for y in range(h)]
    for k, (x, y) in enumerate(points):
        r = math.ceil(size / 2)
        for yy in range(max(0, y - r), min(h, y + r + 1)):
            for xx in range(max(0, x - r), min(w, x + r + 1)):
                distance = int(math.hypot(y - yy, x - xx) * 16)
                if distance < 8 * size:
                    bins[yy][xx].append((distance, k))
    for y in range(h):
        for x in range(w):
            candidates = sorted(bins[y][x])[:3]
            choices = [(d, ink[k]) for d, k in candidates] + [
                (8 * size, background)
            ] * 3
            distance, color = choices[0]
            for d, next_color in choices[1:3]:
                t = max(0, 16 + distance - d)
                color = ((32 - t) * color + t * next_color) // 32
            pixels[y, x] = color
    return pixels


def rgb(layer):
    return np.stack(
        [
            np.frombuffer(
                ch.get_data(layer.width, layer.height, 8, 1), np.uint8
            ).reshape(layer.height, layer.width)
            for _, ch in sorted(
                [
                    (int(info.id), ch)
                    for info, ch in zip(layer._record.channel_info, layer._channels)
                    if int(info.id) in (0, 1, 2)
                ]
            )
        ],
        axis=-1,
    )


def verify(path, expected, control):
    doc = PSDImage.open(path)
    (layer,) = [l for l in doc.descendants() if l.kind == "smartobject"]
    assert layer.bbox == (0, 0, doc.width, doc.height)
    (item,) = layer.tagged_blocks.get_data(b"SoLd").data[b"filterFX"][b"filterFXList"]
    f = item[b"Fltr"]
    assert int(f[b"FlRs"]) == control["randomSeed"]
    assert int(f[b"ClSz"]) == control["cellSize"]
    got = rgb(layer).astype(np.int32)
    delta = np.abs(got - expected)
    assert not delta.any(), (
        path.name,
        int(np.count_nonzero(delta)),
        int(delta.max()),
        np.argwhere(delta)[:3],
    )
    return layer.smart_object.data


def write(path, data):
    rgba = np.dstack((data, np.full(data.shape[:2], 255))).astype(np.uint8)
    rgba.tofile(path)


if not args.returned:
    source.mkdir(parents=True)
cases = [
    (137, 109, 3, 0, 11),
    (144, 112, 4, 37, 12064),
    (163, 117, 5, 18447550, 51877),
    (112, 90, 7, 8679, 614),
    (180, 142, 11, 103058, 12000),
    (248, 199, 20, 2147483647, 2001),
]
controls = []
references = {}
for i, (w, h, n, seed, offset) in enumerate(cases):
    name = f"dots-{i}"
    cut = w * 3 // 5
    control = dict(name=name, w=w, h=h, cellSize=n, randomSeed=seed, crop=cut)
    controls.append(control)
    y, x = np.mgrid[:h, :w]
    src = np.stack(
        [48 + (x * 91 + y * 17 + c * 47 + x * y % 41) % 159 for c in range(3)], axis=-1
    ).astype(np.int32)
    expected = draw(src, n, seed, offset, np.array([34, 96, 68]))
    recolored = draw(src, n, seed, offset, np.array([224, 130, 67]))
    masked = expected.copy()
    masked[:, cut:] = src[:, cut:]
    assert np.any(masked != expected) and np.any(recolored != expected)
    if not args.returned:
        write(root / f"{name}-src.rgba", src)
        write(root / f"{name}-masked.rgba", masked)
    references[name] = {"source": masked, "revealed": expected, "recolor": recolored}
if not args.returned:
    (source / "cases.json").write_text(json.dumps(controls), encoding="utf-8")
    subprocess.run(["node", "tests/point-phase.js", str(root)], check=True)
folders = [source] + ([root / "returned"] if args.returned else [])
samples = 0
for control in controls:
    name = control["name"]
    payloads = []
    for stage, expected in references[name].items():
        for folder in folders:
            payloads.append(verify(folder / f"{name}-{stage}.psd", expected, control))
            samples += expected.size
    assert len(set(payloads)) == 1
print(
    f"checked {len(cases) * 3 * len(folders)} stored layer rasters, {samples} samples, seeds and embedded objects"
)
