"""Check the synthetic missing-boundary PSD and PSB without the PhotoSuper renderer."""
from pathlib import Path
import logging
import sys

import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def decode(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def encode(x):
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)


def check(folder):
    records = []
    for name in ('before.psd', 'repaint.psd', 'edited.psb'):
        changed = name.endswith('.psb')
        doc = PSDImage.open(folder / name)
        assert doc.version == (2 if changed else 1) and len(doc) == 2
        layer = doc[-1]
        assert layer.kind == 'type' and layer.text == ('Second pass' if changed else 'Ink curves\rNew line')
        desc = layer._record.tagged_blocks.get_data(b'TySh')
        assert desc.warp[b'warpStyle'].enum == b'warpArc'
        assert (b'bounds' in desc.text_data) == (b'boundingBox' in desc.text_data) == changed
        records.append((desc.tobytes(), doc.tagged_blocks[b'Txt2'].data.tobytes()))
        x, y, right, bottom = layer.bbox
        pixels = layer.numpy().astype(float)
        fg, alpha = pixels[:, :, :3], pixels[:, :, 3:]
        bg = doc[0].numpy()[y:bottom, x:right, :3].astype(float)
        merged = doc.numpy()[y:bottom, x:right, :3].astype(float)
        background = [255, 255, 255] if name == 'before.psd' else [185, 235, 215]
        assert np.all(np.rint(255 * bg) == background)
        assert np.count_nonzero((alpha > 0) & (alpha < 1)) > 100
        linear = (1 - alpha) * decode(bg) ** (1 / 1.45) + alpha * decode(fg) ** (1 / 1.45)
        gamma = encode(linear ** 1.45)
        ordinary = (1 - alpha) * bg + alpha * fg
        expected, alternative = (ordinary, gamma) if changed else (gamma, ordinary)
        peak = np.max(np.abs(merged - expected)) * 255
        assert peak < 1.1 and np.max(np.abs(merged - alternative)) * 255 > 10
        print(name, merged.size, 'components, maximum error', round(float(peak), 4))
    assert records[0] == records[1]
    assert all(new != old for new, old in zip(records[2], records[0]))


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    check(Path(sys.argv[1]))
