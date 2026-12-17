"""Compare every exposed activation against the source ONNX graph on the CPU."""

from pathlib import Path
from hashlib import sha256
import json
import runpy
import sys
import numpy as np
import onnxruntime as ort

models = runpy.run_path("scripts/build-selection-models.py")["MODELS"]
src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("output/segment-models")
dst = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("output/selection-models")
options = ort.SessionOptions()
options.intra_op_num_threads = 4
options.log_severity_level = 3
results = {}
manifest = json.loads((dst / "inputs.json").read_text())
assert sorted(item["name"] for item in manifest) == [
    "face",
    "objects",
    "people",
    "portrait",
    "portrait",
    "portrait",
    "subject",
]
for item in manifest:
    key, name = item["key"], item["name"]
    file, digest = models[name]
    assert sha256((src / file).read_bytes()).hexdigest() == digest
    session = ort.InferenceSession(
        str(src / file), options, providers=["CPUExecutionProvider"]
    )
    tensor = np.fromfile(dst / f"{key}-input.f32", np.float32)
    tensor = tensor.reshape(1, item["height"], item["width"], 4)[:, :, :, :3].transpose(
        0, 3, 1, 2
    )
    expected = session.run(None, {session.get_inputs()[0].name: tensor})
    for j, reference in enumerate(expected):
        multiple = name in ("face", "objects")
        if j and not multiple:
            break
        channel = session.get_outputs()[j].name if multiple else name
        observed = np.fromfile(dst / f"{key}-{channel}.f32", np.float32)
        if not multiple:
            reference = reference.transpose(0, 2, 3, 1)
        observed = observed.reshape(reference.shape)
        if name == "people":
            observed = np.exp(observed - observed.max(axis=3, keepdims=True))
            observed /= observed.sum(axis=3, keepdims=True)
        elif (
            (name == "objects" and j < 3)
            or channel.startswith(("cls", "obj"))
            or name in ("subject", "portrait")
        ):
            observed = 1 / (1 + np.exp(-np.clip(observed, -80, 80)))
        difference = np.abs(reference - observed)
        avg, peak = float(difference.mean()), float(difference.max())
        print(key, channel, round(avg, 7), round(peak, 6))
        results[f"{key}-{channel}"] = {
            "count": difference.size,
            "mae": avg,
            "peak": peak,
        }
        assert avg < 0.00005 and peak < 0.001
    del session
assert len(results) == 23
(dst / "verified.json").write_text(json.dumps(results, indent=2))
