"""Read verify-lut.js JSONL. Compare unclipped RGB in a separate library."""
import base64
import json
import os
import sys

import numpy as np
import PyOpenColorIO as ocio

ocio.SetLoggingLevel(ocio.LOGGING_LEVEL_NONE)
config = ocio.Config.CreateRaw()


def rgb(data):
    return np.frombuffer(base64.b64decode(data["rgb"]), dtype="<f4").reshape((-1, 3))


points = rgb(json.loads(next(sys.stdin)))
for line in sys.stdin:
    record = json.loads(line)
    interpolation = {"linear": ocio.INTERP_LINEAR, "tetrahedral": ocio.INTERP_TETRAHEDRAL}
    try:
        lut = ocio.FileTransform(src=record["file"], cccId=str(record["index"]),
                                 interpolation=interpolation[record["interpolation"]])
        engine = config.getProcessor(lut).getOptimizedCPUProcessor(
            ocio.BIT_DEPTH_F32, ocio.BIT_DEPTH_F32, ocio.OPTIMIZATION_NONE)
        output = points.copy()
        engine.applyRGB(output)
        if "rgb" in record:
            difference = np.abs(rgb(record) - output)
            record["max"] = float(difference.max())
            record["bounded"] = float((difference / np.maximum(np.abs(output), 1)).max())
            record["unitMax"] = float(difference[:768].max())
            record["mae"] = float(difference.mean())
            record["samples"] = int(difference.size)
    except Exception as e:
        record["ocioError"] = str(e).splitlines()[0][:260]
    # Colour also understands rectangular CSP grids and Resolve tables
    # with a pre-shaper and an IRIDAS title. Keep failures of OCIO visible.
    if "ocioError" in record and "rgb" in record and record["interpolation"] == "linear" and "--colour" in sys.argv:
        try:
            import colour

            method = "Cinespace" if record["file"].lower().endswith(".csp") else "Resolve Cube"
            table = colour.read_LUT(record["file"], method=method)
            inside = points[:768]
            error = np.abs(table.apply(inside) - rgb(record)[:len(inside)])
            record["colour"] = dict(max=float(error.max()), mae=float(error.mean()), samples=int(error.size))
        except Exception as e:
            record["colourError"] = str(e)[:260]
    record.pop("rgb", None)
    record["file"] = os.path.basename(record["file"])
    print(json.dumps(record, ensure_ascii=False))
