"""Compare synthetic masked pattern layers with Photoshop's own recomposition."""

import json
import sys
from pathlib import Path
import logging
import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.disable(logging.WARNING)
TYPES.pop(1074, None)


def inspect(path, c):
    doc = PSDImage.open(path)
    assert doc.depth == c["depth"] and len(doc) == len(c["layers"]) + 1
    assert doc.size == (c["row"] * c["sx"], c["sy"] * len(c["layers"]) // c["row"])
    for i, l in enumerate(c["layers"]):
        target = doc[i + 1]
        assert target.name == "Ang" + str(i)
        f = target.tagged_blocks.get_data(b"PtFl")
        assert f[b"Ptrn"][b"Idnt"].value.rstrip("\0") == l["fill"]["id"]
        phase = f.get(b"phase", {})
        assert np.allclose(
            [
                float(f.get(b"Angl", 0)),
                float(f.get(b"Scl ", 100)) / 100,
                float(phase.get(b"Hrzn", 0)),
                float(phase.get(b"Vrtc", 0)),
            ],
            [l["angle"], l["scale"], l["x"], l["y"]],
            rtol=0,
            atol=1e-6,
        )
    z = doc._record.image_data.get_data(doc._record.header)
    return np.stack(
        [
            np.frombuffer(x, dtype={8: "u1", 16: ">u2", 32: ">f4"}[doc.depth]).reshape(
                doc.height, doc.width
            )
            for x in z[:3]
        ],
        axis=2,
    ).astype("f8") * (255 / {8: 255, 16: 65535, 32: 1}[doc.depth])


def compare(root):
    cases = json.loads((root / "input" / "cases.json").read_text(encoding="utf-8"))
    results = []
    for c in cases:
        file = c["name"] + ".psd"
        src = inspect(root / "input" / file, c)
        dst = inspect(root / "returned" / file, c)
        err = np.abs(src - dst)
        tile = (
            err.reshape(-1, c["sy"], c["row"], c["sx"], 3)
            .transpose(0, 2, 1, 3, 4)
            .reshape(len(c["layers"]), -1)
        )
        for l, v in zip(c["layers"], tile):
            results.append(
                dict(
                    file=file,
                    name=l["angle"],
                    scale=l["scale"],
                    x=l["x"],
                    y=l["y"],
                    mae=float(v.mean()),
                    peak=float(v.max()),
                    depth=c["depth"],
                    over2=int((v > 2).sum()),
                    samples=v.size,
                )
            )
    summary = dict(
        documents=len(cases),
        tiles=len(results),
        samples=sum(x["samples"] for x in results),
        over2=sum(x["over2"] for x in results),
        max=max(x["peak"] for x in results),
        mae=float(
            np.average(
                [x["mae"] for x in results], weights=[x["samples"] for x in results]
            )
        ),
        byDepth={
            str(d): max(x["peak"] for x in results if x["depth"] == d)
            for d in [8, 16, 32]
        },
    )
    print(json.dumps(summary))
    for e in sorted(results, key=lambda v: -v["peak"])[:8]:
        if e["peak"] > 2:
            print(e)
    assert summary["tiles"] == 2190 and summary["over2"] == 0 and summary["mae"] < 0.02
    (root / "verified.json").write_text(
        json.dumps(dict(summary=summary, results=results), indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    compare(Path(sys.argv[1]))
