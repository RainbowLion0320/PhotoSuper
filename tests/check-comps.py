"""Independent readback of PSD/Smart Object records from browser.comps.js."""
import io
import zipfile
from pathlib import Path
from psd_tools import PSDImage
from PIL import Image

root = Path("output/playwright")
for file in ["comps.psd", "comps-reopen.psd", "comps-instance.psd"]:
    p = PSDImage.open(root / file)
    index = p.image_resources.get_data(1065)
    records = p._record._get_layer_info().layer_records
    layers = {l.layer_id: l for l in p.descendants()}
    assert [c[b"Nm  "].value.rstrip("\0") for c in index[b"list"]] == ["封面", "精简版"]
    assert index[b"list"][1][b"comment"].value.rstrip("\0") == "弱化标题，隐藏栏目"
    assert [int(c[b"compID"]) for c in index[b"list"]] == [1, 2]
    assert [int(c[b"capturedInfo"]) for c in index[b"list"]] == [15, 15]
    assert layers[8].opacity == 140 and layers[8].kind == "type"
    assert not layers[7].visible
    for i in range(1, 9):
        l = layers[i]
        meta = l._record.tagged_blocks.get_data(b"shmd")
        cmls = next(m.data for m in meta if m.key == b"cmls")
        assert int(cmls[b"LyrI"]) == i
        states = cmls[b"layerSettings"]
        assert [int(s[b"compList"][0]) for s in states] == [1, 2, 0]
        if i == 8:
            assert [int(s[b"Ofst"][b"Hrzn"]) for s in states[:2]] == [-10, 0]
            assert [round(s[b"blendOptions"][b"Opct"].value) for s in states[:2]] == [100, 55]
        if i == 7:
            assert states[0][b"enab"].value and not states[1][b"enab"].value
    if file == "comps-instance.psd":
        obj = next(l for l in p if l.kind == "smartobject")
        assert obj.smart_object.data == (root / "comps.psd").read_bytes()
        desc = obj._record.tagged_blocks.get_data(b"SoLd").data
        assert int(desc[b"comp"]) == int(desc[b"compInfo"][b"compID"]) == 1
        assert int(desc[b"compInfo"][b"originalCompID"]) == 2
    else:
        assert int(index[b"lastAppliedComp"]) == 2
with zipfile.ZipFile(root / 'comps.zip') as z:
    assert z.testzip() is None and z.namelist() == ['001-封面.png','002-精简版.png']
    for f in z.namelist():
        with Image.open(io.BytesIO(z.read(f))) as image:
            assert image.width == 1024
            image.verify()
with Image.open(root / "comps-sheet.png") as sheet:
    assert sheet.width >= 1280 and sheet.height > 420
    sheet.verify()
print("Comps, choices, native type, offsets and original resource verified")
