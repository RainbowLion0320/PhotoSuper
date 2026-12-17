"""Read native swatches, transparency, saved selections and pixel masks with psd-tools."""

import logging
import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Resource
from psd_tools.psd.image_resources import TYPES

TYPES.pop(1074, None)
logging.disable(logging.WARNING)


def read(path, *, mask=False):
    d = PSDImage.open(path)
    assert d.size == (337, 233) and len(d) == 2 and d[1].name == "Canvas", path
    assert not d[0].visible and d[1].visible, path
    dtype = {8: "u1", 16: ">u2", 32: ">f4"}[d.depth]
    scale = {8: 255, 16: 65535, 32: 1}[d.depth]
    names = d.image_resources.get_data(
        Resource.ALPHA_NAMES_UNICODE
    ) or d.image_resources.get_data(Resource.ALPHA_NAMES_PASCAL)
    names = [n.rstrip("\x00") for n in names]
    assert len(names) == len(set(names))

    def array(data):
        return np.frombuffer(data, dtype=dtype).reshape(d.height, d.width)

    records = d._record.image_data.get_data(d._record.header)
    masks = dict(zip(names, map(array, records[-len(names) :])))
    layer = d[1]
    assert layer.bbox == (0, 0, d.width, d.height) and layer.kind == "pixel"
    layers = {
        int(info.id): array(
            c.get_data(layer.width, layer.height, d.depth, d._psd.version)
        )
        for info, c in zip(layer._record.channel_info, layer._channels)
    }
    n = {"RGB": 3, "LAB": 3, "CMYK": 4, "GRAYSCALE": 1}[d.color_mode.name]
    pixels = np.stack([layers[i] for i in [*range(n), -1]])
    if mask:
        m = layer.mask
        assert m and not m.disabled and not m.flags.invert_mask and m.bbox == layer.bbox
        return masks, pixels, scale, layers[-2]
    return masks, pixels, scale


def compare(a, b, scale):
    gap = abs(a.astype(float) - b.astype(float))
    peak = float(gap.max(initial=0))
    assert peak <= (1 if scale == 65535 else 0), (
        peak,
        int(np.count_nonzero(gap)),
        np.argwhere(gap == peak)[0].tolist(),
    )
    return peak
