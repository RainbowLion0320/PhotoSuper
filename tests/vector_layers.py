"""Read alpha and premultiplied white stroke coverage from the actual PSD records."""

import numpy as np


def alpha(doc, layer):
    x, y, r, b = layer.bbox
    out = np.zeros((doc.height, doc.width), np.int16)
    i, j = max(x, 0), max(y, 0)
    u, v = min(r, doc.width), min(b, doc.height)
    if u <= i or v <= j:
        return out
    channel = layer._channels[[c.id for c in layer._record.channel_info].index(-1)]
    data = channel.get_data(layer.width, layer.height, 8, doc.version)
    plane = np.frombuffer(data, dtype=np.uint8).reshape(layer.height, layer.width)
    out[j:v, i:u] = plane[j - y : v - y, i - x : u - x]
    return out


def dash_values(layer):
    st = layer.tagged_blocks.get_data(b"vstk")
    (path,) = layer.vector_mask.paths
    return (
        layer.name,
        st[b"strokeStyleLineAlignment"].enum,
        st[b"strokeStyleLineCapType"].enum,
        st[b"strokeStyleLineWidth"].value,
        st[b"strokeStyleLineDashOffset"].value,
        tuple((k.preceding, k.anchor, k.leaving) for k in path),
        [v.value for v in st.get(b"strokeStyleLineDashSet", [])],
    )


def read_layers(doc):
    assert doc.depth == 8
    layers = {}
    for layer in list(doc)[1:]:
        assert layer.name not in layers
        data = np.zeros((doc.height, doc.width, 2), np.float64)
        x, y, x2, y2 = layer.bbox
        for k, index in enumerate([-1, 0]):
            channel = layer._channels[
                [c.id for c in layer._record.channel_info].index(index)
            ]
            raw = channel.get_data(layer.width, layer.height, doc.depth, doc.version)
            plane = np.frombuffer(raw, dtype=np.uint8).reshape(
                layer.height, layer.width
            )
            data[max(0, y) : y2, max(0, x) : x2, k] = plane[
                max(0, -y) : doc.height - y, max(0, -x) : doc.width - x
            ]
        # Ignore unobservable RGB under full transparency. Keep edge color.
        data[:, :, 1] *= data[:, :, 0] / 255
        layers[layer.name] = data
    return layers
