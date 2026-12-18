"""Read-only independent check for layered RGB PSD/PSB inpainting fixtures.

Requires psd-tools and NumPy. An optional file of one coverage byte per
document pixel checks that the saved mask also matches the intended scope.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import numpy as np
from psd_tools import PSDImage


def layer_key(layer):
    metadata = (layer.name, layer.kind, layer.layer_id, layer.bbox, layer.visible,
                layer.opacity, layer.blend_mode, layer.clipping)
    text = (layer.text, layer.transform) if layer.kind == "type" else None
    streams = [(i.id, c.compression, sha256(c.data).digest())
               for i, c in zip(layer._record.channel_info, layer._channels)]
    return metadata, text, streams


def inspect(before, after, intended=None):
    a, b = PSDImage.open(before), PSDImage.open(after)
    assert a.size == b.size and a.depth == b.depth and a.color_mode == b.color_mode
    assert a.depth in (8, 16) and a.color_mode.name == "RGB"
    assert len(b) == len(a) + 1 and b[-1].kind == "pixel" and b[-1].has_mask()
    layers = list(a.descendants())
    assert [layer_key(l) for l in layers] == [layer_key(l) for l in list(b.descendants())[:-1]], "source layers"
    m = b[-1].mask
    assert not m.disabled and m.background_color == 0
    assert 0 <= m.left < m.right <= b.width and 0 <= m.top < m.bottom <= b.height
    coverage = np.zeros((b.height, b.width), dtype=np.uint8)
    coverage[m.top:m.bottom, m.left:m.right] = np.asarray(m.topil())
    if intended is not None:
        assert coverage.tobytes() == Path(intended).read_bytes(), "mask differs from intended scope"
    assert np.any(coverage) and np.any(coverage == 0)
    # Compare the merged image at its native depth, without an 8-bit display conversion.
    changed = np.zeros_like(coverage, dtype=bool)
    original = a._record.image_data.get_data(a._record.header)
    saved = b._record.image_data.get_data(b._record.header)
    assert len(original) == len(saved) and len(saved) >= 3
    dtype = ">u2" if a.depth == 16 else "u1"
    for x, y in zip(original, saved):
        changed |= (np.frombuffer(x, dtype=dtype) != np.frombuffer(y, dtype=dtype)).reshape(changed.shape)
    assert not np.any(changed & (coverage == 0)), "pixels changed outside mask"
    assert np.any(changed), "fixture did not exercise the edit"
    return dict(depth=b.depth, originalLayers=len(layers), liveText=sum(l.kind == "type" for l in layers),
                changed=int(changed.sum()), protectedPixels=int((coverage == 0).sum()), changedOutside=0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before")
    parser.add_argument("after")
    parser.add_argument("--intended", help="optional full-canvas raw 8-bit coverage")
    print(json.dumps(inspect(**vars(parser.parse_args()))))
