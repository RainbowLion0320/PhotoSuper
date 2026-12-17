"""Convert pinned ONNX networks to PhotoSuper's fixed, offline tensor layout.

This developer conversion is optional. The editor only accepts image pixels.
Pass a directory containing the original files listed in assets/README.md.
"""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct
import zlib

import numpy as np
import onnx
from onnx import helper, numpy_helper

MODELS = {
    "objects": (
        "object_detection_nanodet_2022nov.onnx",
        "4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186",
    ),
    "portrait": (
        "modnet.onnx",
        "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9",
    ),
    "people": (
        "human_segmentation_pphumanseg_2023mar.onnx",
        "552d8a984054e59b5d773d24b9b12022b22046ceb2bbc4c9aaeaceb36a9ddf24",
    ),
    "subject": (
        "u2netp.onnx",
        "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
    ),
    "face": (
        "face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    ),
}


def aligned(n):
    return (n + 3) // 4 * 4


def simplify_portrait(graph, constants):
    """Combine the two explicit halves of IBNorm and the SE subgraph."""
    producer = {n.output[0]: n for n in graph.node}
    for n in graph.node:
        if n.op_type == "Constant":
            constants[n.output[0]] = numpy_helper.to_array(
                helper.get_attribute_value(n.attribute[0])
            )
    for n in graph.node:
        kind = n.op_type
        if kind == "Mul":
            # The single SE block is average -> matmul -> relu -> matmul -> sigmoid.
            recurrent = [v.input[1] for v in graph.node if v.op_type == "MatMul"]
            assert len(recurrent) == 2 and producer[n.input[1]].op_type == "Expand"
            yield helper.make_node("Gate", [n.input[0], *recurrent], n.output)
        elif kind == "Concat":
            first = producer[n.input[0]] if n.input[0] in producer else None
            if first and first.op_type == "BatchNormalization":
                bn = first
                instance = producer[n.input[1]]
                assert instance.op_type == "InstanceNormalization"
                a, b = (producer[x.input[0]] for x in (bn, instance))
                assert a.input[0] == b.input[0]
                assert (
                    constants[a.input[1]].item() == 0
                    and constants[a.input[2]].item() == constants[b.input[1]].item()
                )
                assert np.all(constants[instance.input[1]] == 1) and np.all(
                    constants[instance.input[2]] == 0
                )
                for norm in (bn, instance):
                    eps = next(a.f for a in norm.attribute if a.name == "epsilon")
                    assert abs(eps - 1e-5) < 1e-10
                yield helper.make_node("IBN", [a.input[0], *bn.input[1:]], n.output)
            elif next(a.i for a in n.attribute if a.name == "axis") == 1:
                yield n
        elif kind in ("Conv", "Add", "Resize", "Clip") or (
            kind == "Relu" and producer[n.input[0]].op_type != "MatMul"
        ):
            yield n
        elif kind == "Sigmoid" and n.output[0] == graph.output[0].name:
            yield n


def convert(source, name, output):
    filename, digest = MODELS[name]
    path = source / filename
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("Unexpected " + name + " model digest")
    graph = onnx.shape_inference.infer_shapes(
        onnx.load(path, load_external_data=False)
    ).graph
    shapes = {
        v.name: tuple(int(d.dim_value) for d in v.type.tensor_type.shape.dim)
        for v in [*graph.value_info, *graph.input, *graph.output]
    }
    constants = {v.name: numpy_helper.to_array(v) for v in graph.initializer}
    aliases = {graph.input[0].name: 0}
    portrait = name == "portrait"
    nodes = list(simplify_portrait(graph, constants)) if portrait else graph.node
    users = Counter(s for node in nodes for s in node.input if node.op_type != "Shape")
    ops = []
    weights = []
    pixels = 512 if portrait else shapes[graph.input[0].name][-1]
    specs = [(pixels, 3)]
    for node in nodes:
        kind = node.op_type
        attrs = {a.name: helper.get_attribute_value(a) for a in node.attribute}
        out = node.output[0]
        if kind in ("Shape", "Constant", "Slice", "Unsqueeze", "Gather", "Cast") or (
            kind == "Concat" and attrs["axis"] == 0
        ):
            continue
        if kind == "Split":
            index = aliases[node.input[0]]
            size, channels = specs[index]
            assert attrs["axis"] == 1 and sum(attrs["split"]) == channels
            first = 0
            for key, n in zip(node.output, attrs["split"], strict=True):
                ops.append(["slice", [index], size, n, first])
                specs.append((size, n))
                aliases[key] = len(ops)
                first += n
            continue
        if kind == "Transpose" and attrs["perm"] == [0, 2, 1, 3, 4]:
            index = aliases[node.input[0]]
            size, channels = specs[index]
            assert shapes[node.input[0]] == (1, 2, channels // 2, size, size)
            ops.append(["shuffle", [index], size, channels])
            specs.append((size, channels))
            aliases[out] = len(ops)
            continue
        if kind in (
            "Relu",
            "Clip",
            "LeakyRelu",
            "Sigmoid",
            "Softmax",
            "Reshape",
            "Transpose",
        ):
            index = aliases[node.input[0]]
            if kind in ("Relu", "Clip", "LeakyRelu"):
                assert users[node.input[0]] == 1 and ops[index - 1][0] in (
                    "conv",
                    "add",
                    "ibn",
                )
                if kind == "Clip":
                    assert [constants[k].item() for k in node.input[1:]] == [0, 6]
                ops[index - 1][-1] = 2 if kind == "Clip" else 1
                if kind == "LeakyRelu":
                    assert abs(attrs["alpha"] - 0.1) < 1e-6
                    ops[index - 1][-1] = 3
            if kind == "Transpose":
                assert attrs["perm"] in ([0, 2, 3, 1], [0, 3, 2, 1], [0, 2, 1])
            aliases[out] = index
            continue
        multi = kind in ("Add", "Concat")
        inputs = [aliases[x] for x in (node.input if multi else node.input[:1])]
        size, channels = specs[inputs[0]]
        extent = size if portrait else shapes[out][-1]
        params = []
        if kind == "Conv":
            w, b = [constants[x] for x in node.input[1:]]
            count, inner, h, k = w.shape
            assert h == k and k in (1, 3, 5)
            stride = attrs["strides"][0]
            dilation = attrs["dilations"][0]
            assert (
                attrs["strides"] == [stride] * 2
                and attrs["dilations"] == [dilation] * 2
            )
            if attrs.get("auto_pad") == b"SAME_UPPER":
                pad = max(0, (extent - 1) * stride + (k - 1) * dilation + 1 - size) // 2
            else:
                pad = attrs.get("pads", [0])[0]
                assert attrs.get("pads", [0] * 4) == [pad] * 4
            group = attrs.get("group", 1)
            if portrait:
                extent = (size + 2 * pad - dilation * (k - 1) - 1) // stride + 1
            depthwise = group != 1
            if depthwise:
                assert group == channels == count and inner == 1
                packed = np.pad(
                    w[:, 0], ((0, aligned(count) - count), (0, 0), (0, 0))
                ).transpose(1, 2, 0)
            else:
                assert inner == channels
                padded = np.pad(
                    w,
                    (
                        (0, aligned(count) - count),
                        (0, aligned(channels) - channels),
                        (0, 0),
                        (0, 0),
                    ),
                )
                block = 16 if aligned(count) % 16 == 0 else 4
                packed = padded.reshape(-1, block, aligned(channels), k, k).transpose(
                    0, 3, 4, 2, 1
                )
            weights.extend([np.pad(b, (0, aligned(count) - count)), packed.ravel()])
            params = [k, stride, dilation, pad, int(depthwise), 0]
            typ = "conv"
        elif kind == "IBN":
            gamma, beta, mu, var = [constants[x] for x in node.input[1:]]
            assert len(gamma) == channels // 2 and channels % 8 == 0
            scale = gamma / np.sqrt(var + 1e-5)
            weights.extend([scale, beta - mu * scale])
            count = channels
            typ, params = "ibn", [0]
        elif kind == "Gate":
            down, up = [constants[x] for x in node.input[1:]]
            assert down.shape == up.T.shape and down.shape[0] == channels
            weights.extend([down.T.ravel(), up.T.ravel()])
            count = channels
            typ, params = "gate", [down.shape[1]]
        elif kind == "Add":
            assert len(inputs) == 2 and specs[inputs[0]] == specs[inputs[1]]
            count = channels
            typ, params = "add", [0]
        elif kind == "Resize":
            if portrait:
                scales = constants[node.input[2]]
                assert scales[2] == scales[3]
                extent = int(size * scales[2])
            if not extent:
                target = next(
                    x for x in graph.node if out in x.input and x.op_type == "Concat"
                )
                extent = shapes[target.output[0]][-1]
            count = channels
            typ = attrs["mode"].decode()
            assert (
                typ == "linear"
                and attrs["coordinate_transformation_mode"]
                in (b"half_pixel", b"pytorch_half_pixel")
            ) or (
                typ == "nearest"
                and attrs["coordinate_transformation_mode"] == b"asymmetric"
            )
        elif kind == "MaxPool" and attrs["kernel_shape"] == [3, 3]:
            assert (
                attrs["pads"] == [1] * 4
                and attrs["strides"] == [2, 2]
                and extent * 2 == size
            )
            typ, count = "pool3", channels
        elif kind == "MaxPool":
            assert attrs["kernel_shape"] == attrs["strides"] == [2, 2] and not any(
                attrs.get("pads", [])
            )
            assert extent == (size + int(attrs.get("ceil_mode", 0))) // 2
            typ, count = "pool", channels
        elif kind == "Concat":
            assert attrs["axis"] == 1 and all(specs[i][0] == size for i in inputs)
            count = sum(specs[i][1] for i in inputs)
            typ = "join"
        else:
            raise ValueError(kind)
        assert 0 < extent <= 640 and count > 0
        assert portrait or (
            shapes[out][1] in (0, count) and shapes[out][-2] in (0, extent)
        )
        specs.append((extent, count))
        ops.append([typ, inputs, extent, count, *params])
        aliases[out] = len(ops)
    multi_output = name in ("face", "objects")
    exposed = graph.output if multi_output else graph.output[:1]
    outputs = {v.name if multi_output else name: aliases[v.name] for v in exposed}
    # The final activations are handled in JS so detector decoding and
    # masks share one explicit confidence convention.
    header = json.dumps(
        dict(model=name, pixels=pixels, ops=ops, outputs=outputs),
        separators=(",", ":"),
        sort_keys=True,
    ).encode("ascii")
    data = np.concatenate(weights).astype("<f4")
    assert np.isfinite(data).all()
    # Group bytes of equal significance before DEFLATE, without rounding.
    planes = data.view(np.uint8).reshape(-1, 4).T.tobytes()
    encoded = b"PsN2" + struct.pack("<I", len(header)) + header + planes
    compressed = struct.pack("<I", len(encoded)) + zlib.compress(encoded, 9)
    target = output / (name + "-model.bin")
    target.write_bytes(compressed)
    print(name, len(ops), len(compressed), sha256(compressed).hexdigest())


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run with assertions enabled")
    args = argparse.ArgumentParser()
    args.add_argument("models", type=Path)
    args.add_argument("--output", type=Path, default=Path("assets"))
    options = args.parse_args()
    options.output.mkdir(exist_ok=True, parents=True)
    for model in MODELS:
        convert(options.models, model, options.output)
