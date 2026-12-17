"""Compare PSD merged channels, layer flags and native effects after host saves."""

import json
import logging
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)


def pixels(d):
    # PSD stores a white-matted preview. Compare those channels and the
    # merged transparency without unmatting noise near zero alpha.
    raw = d._record.image_data.get_data(d._record.header)
    assert 3 <= len(raw) <= 4
    a = np.frombuffer(b"".join(raw), "u1" if d.depth == 8 else ">u2")
    return a.reshape(-1, d.height, d.width).astype(float) / (
        257 if d.depth == 16 else 1
    )


def settings(d, row, edited):
    assert (d.width, d.height, d.depth, len(d)) == tuple(
        row[k] for k in ("width", "height", "depth", "count")
    )
    result = {}
    bases = {r["name"]: r for r in row["bases"]}
    for layer in d:
        name = layer.name
        if name not in bases and not name.startswith(("Clip ", "S", "spot")):
            continue
        tags = layer.tagged_blocks
        if name in bases:
            base = bases[name]
            for tag, key, default in [
                (b"clbl", "grouped", 1),
                (b"infx", "inside", 0),
                (b"tsly", "shape", 1),
            ]:
                assert bool(tags.get_data(tag, default)) == base[key], (
                    name,
                    key,
                    row["file"],
                )
            assert layer.has_mask() == base["mask"]
            if layer.has_mask():
                assert layer.mask.parameters.user_mask_density == 153
            assert not layer.clipping
        if name.startswith("Clip "):
            assert layer.clipping
            if edited:
                assert layer.opacity == 116
        effects = []
        for effect in layer.effects:
            eff = type(effect).__name__
            opacity = float(effect.opacity)
            if row["type"] in ("blur", "spread"):
                assert abs(opacity - (70 if edited else 100)) < 0.01, (name, opacity)
            effects.append(
                (
                    eff,
                    getattr(effect, "size", 0),
                    float(effect.descriptor.get(b"Ckmt", 0)),
                    float(effect.descriptor.get(b"Inpr", 0)),
                    getattr(effect.descriptor.get(b"GlwT"), "enum", b""),
                    getattr(effect, "distance", 0),
                    round(opacity, 3),
                )
            )
        if row["type"] in ("blur", "spread"):
            assert len(effects) == 1
        result[name] = (
            layer.opacity,
            layer.blend_mode.name,
            tags.get_data(b"iOpa", 255),
            # Photoshop reorders descriptor keys for different kinds.
            # Stable sort keeps the order of effects of the same kind.
            sorted(effects, key=lambda effect: effect[0]),
        )
    assert bases.keys() <= result.keys()
    return result


def compare(root):
    rows = json.loads((root / "input/cases.json").read_text(encoding="utf8"))
    assert len(rows) == len({r["file"] for r in rows}) == 109
    assert sum(len(r["bases"]) for r in rows) == 576
    counted = 0
    docs = []
    edited = root.name == "edited"
    for row in rows:
        name = row["file"]
        a, b = [PSDImage.open(root / folder / name) for folder in ("input", "returned")]
        ours = settings(a, row, edited)
        host = settings(b, row, edited)
        assert ours == host, (
            name,
            [(k, v, host.get(k)) for k, v in ours.items() if v != host.get(k)][:2],
        )
        counted += len(ours)
        x, y = pixels(a), pixels(b)
        assert x.shape == y.shape, (name, x.shape, y.shape)
        if edited:
            original = PSDImage.open(root.parent / "returned" / name)
            assert len(original) == len(a)
            for old, new in zip(original, a, strict=True):
                assert old.name == new.name
                assert [c.data for c in old._channels] == [
                    c.data for c in new._channels
                ], (name, new.name)
                if new.name.startswith("Base "):
                    for key, default in [(b"clbl", 1), (b"infx", 0)]:
                        assert old.tagged_blocks.get_data(
                            key, default
                        ) != new.tagged_blocks.get_data(key, default)
        diff = abs(x - y)
        docs.append(
            dict(
                file=name,
                kind=row["type"],
                samples=x.size,
                mae=float(diff.mean()),
                peak=float(diff.max()),
                aboveTwo=int((diff > 2).sum()),
            )
        )
    total = sum(r["samples"] for r in docs)
    summary = dict(
        files=len(docs),
        layers=counted,
        samples=total,
        mean=sum(r["mae"] * r["samples"] for r in docs) / total,
        peak=max(r["peak"] for r in docs),
        aboveTwo=sum(r["aboveTwo"] for r in docs),
    )
    print(summary)
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, files=docs), indent=2), encoding="utf8"
    )
    return docs


if __name__ == "__main__":
    root = Path(sys.argv[1])
    docs = compare(root)
    if (root / "edited" / "returned").is_dir():
        docs += compare(root / "edited")
    assert max(docs, key=lambda r: r["peak"])["peak"] <= 2, sorted(
        docs, key=lambda r: -r["peak"]
    )[:3]
