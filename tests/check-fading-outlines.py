"""Compare vector fill, stroke and fade order in the three saved composites."""
from pathlib import Path
import hashlib
import json
import sys

import numpy as np
from tone_check import PSDImage


def read(path):
    d = PSDImage.open(path)
    assert d.size == (384, 288) and d.depth == 8
    assert d.channels == (4 if "-clear" in path.name else 3)
    shapes = [x for x in d if x.has_vector_mask()]
    assert [x.opacity for x in shapes] == [255, 254, 148, 129, 128, 127, 109, 48, 17, 2, 1, 0]
    image = np.frombuffer(b"".join(d._record.image_data.get_data(d._record.header)), np.uint8)
    assert image.size == d.width*d.height*d.channels
    settings = [(x.name,x.opacity,x.tagged_blocks.get_data(b"vstk"),
                 [[(k.preceding,k.anchor,k.leaving) for k in p] for p in x.vector_mask.paths],
                 [c.data for c in x._channels]) for x in shapes]
    return image, settings


def check(root):
    rows = json.loads((root / "input" / "cases.json").read_text())
    assert len(rows) == len({o["file"] for o in rows}) == 27
    total, delta, worst = 0, 0, 0
    h=hashlib.sha256()
    for row in rows:
        file=row["file"]
        source,_=read(root / "input" / file)
        after,settings=read(root / "returned" / file)
        rebuilt,saved=read(root / "rebuilt" / file)
        assert settings == saved, file
        assert np.array_equal(rebuilt,after), file
        h.update(file.encode("ascii"))
        h.update(after)
        total+=after.size
        d=np.abs(source.astype(int)-after)
        if d.max():
            assert file.startswith(("dash-", "only-")),file
            delta+=int(np.count_nonzero(d))
            worst=max(worst,int(d.max()))
            print(file,int(np.count_nonzero(d)),int(d.max()))
    print("New drawing",delta,worst,"native readback",total,h.hexdigest())
    assert total == 9953280 and delta <= 8933 and worst <= 9
    assert h.hexdigest() == "906b6e5987ff59478716a8311cf7e832c6eb73da05ab736a1662994a82b6ef0b"


if __name__=="__main__":
    check(Path(sys.argv[1]))
