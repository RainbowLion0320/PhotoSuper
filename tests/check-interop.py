"""Read the synthetic PSD, PSB, PDF and TIFF files in two directions using psd-tools.

No Photoshop host is involved. The return archive here is the one produced
in the browser using the simulated host, which has deterministic strings.
"""

import csv
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from zlib import adler32

import logging
import numpy as np
import psdtags
import pikepdf
import json
import struct
from zlib import crc32
from psd_tools import PSDImage
import tifffile

logging.getLogger('psdtags').setLevel(logging.ERROR)

def tiff_case(data, row, returning):
    with tifffile.TiffFile(BytesIO(data)) as f:
        assert len(f.pages) == 1
        p = f.pages[0]
        assert p.bitspersample == int(row['depth'])
        assert (p.imagewidth, p.imagelength) == (int(row['width']), int(row['height']))
        assert p.photometric == {'RGB': 2, 'CMYK': 5, 'Grayscale': 1}[row['mode']]
        assert p.samplesperpixel == {'RGB': 3, 'CMYK': 4, 'Grayscale': 1}[row['mode']] + int(row['extraChannels'])
        assert np.isfinite(p.asarray()).all()
        layers = psdtags.TiffImageSourceData.frombytes(p.tags[37724].value).layers
    return check_layers(layers, row, returning)


def pdf_case(data, row, returning):
    with pikepdf.open(BytesIO(data)) as f:
        assert len(f.pages) == 1 and not f.check_pdf_syntax()
        private = f.pages[0].PieceInfo.AdobePhotoshop.Private
        im = private.CompositeImage
        assert (im.Width, im.Height) == (int(row["width"]), int(row["height"]))
        assert im.BitsPerComponent == int(row["depth"])
        assert im.read_bytes()
        assert len(f.attachments) == 0
        stream = private.StandardImageFileData.read_bytes()
        assert len(stream) == private.StandardImageFileLength
        if int(row['extraChannels']):
            assert private.SpotChannels.N == 1
        layers = psdtags.TiffImageSourceData.frombytes(b'Adobe Photoshop Document Data Block\0' + stream).layers
    return check_layers(layers, row, returning)


def check_layers(layers, row, returning):
    assert len(layers) == int(row['layers'])
    assert [l.opacity for l in layers if l.name == 'Probe'] == [212]
    assert [l.name for l in layers if l.name == 'ReturnStripe'] == (['ReturnStripe'] if returning else [])
    keys = [t.key.name for l in layers for t in l.info]
    assert keys.count('TYPE_TOOL_OBJECT_SETTING') == int(row['text'])
    assert keys.count('SMART_OBJECT_LAYER_DATA') == int(row['smart'])
    planes = 0
    for l in layers:
        for ch in l.channels:
            if ch.data is not None and ch.data.size:
                assert np.isfinite(ch.data).all()
                planes += 1
    return len(layers), planes


def print_case(doc, row, returning):
    assert doc.depth == int(row['depth']) and doc.size == (312, 192)
    assert len(doc._record.color_mode_data.value) == {'DUOTONE':524, 'INDEXED':768}.get(doc.color_mode.name, 0)
    assert doc.channels == (3 if doc.color_mode.name == 'MULTICHANNEL' else 1)
    values = doc._record.image_data.get_data(doc._record.header)
    assert all(len(p) == 312 * 192 * doc.depth // 8 for p in values)
    if returning:
        initial = PSDImage.open(Path('validation/photoshop/cases') / row['file'])
        assert initial._record.color_mode_data.value == doc._record.color_mode_data.value
        assert initial._record.image_data.get_data(initial._record.header) == values
    return len(values)


def check_controls(doc, flat, smart, name, returning, *, host=False, adobe_saved=False):
    layers = {layer.name: layer for layer in flat}
    def record(layer, key):
        return layers[layer].tagged_blocks.get_data(key)
    if name in ('panorama.psd', 'focus-stack.psd'):
        assert all(l.has_mask() for l in smart)
        target = layers['Center' if name == 'panorama.psd' else 'Front']
        params = target._record.mask_data.parameters
        assert (params.user_mask_density == 204) if returning else (params is None)
    if name == 'stack-stats.psd':
        source = PSDImage.open(BytesIO(smart[0].smart_object.data))
        packet = source.image_resources.get_data(4991)
        assert packet.startswith(b'PsST\0PhotoSuper\0')
        assert struct.unpack_from('>2I', packet, 16) == (1, crc32(packet[24:]))
        recipe = json.loads(packet[24:])
        assert recipe['options']['mode'] == ('maximum' if returning else 'median')
        assert len(source) == 8 and all(not l.visible for l in source[:-1]) and source[-1].visible
        assert recipe['visible'] == [l.layer_id for l in source[:-1]]
    if name in ('hdr-merge.psd', 'exr-parts.psd'):
        assert doc.depth == 32
        if returning:
            assert record('ReturnExposure', b'expA').exposure == -1.25
        else:
            assert 'ReturnExposure' not in layers
        if name == 'hdr-merge.psd':
            assert list(doc.image_resources.get_data(1045)) == ['去重影区域\0']
        else:
            packet = doc.image_resources.get_data(4992)
            if host and packet is None:
                settings = doc.tagged_blocks.get_data(b'extn')[b'generatorSettings']
                packet = settings[b'photosuper'][b'photoSuper_lightSource'].value
            assert packet.startswith(b'PsHF\0PhotoSuper\0')
            version, size, checksum = struct.unpack_from('>3I', packet, 16)
            body = packet[28:]
            assert version == 1 and crc32(body) == checksum
            assert json.loads(body[:size])['embed'] and body[size:].startswith(b'v/1\x01')
    if name.startswith('lookup-'):
        t = record('LookupTarget', b'clrL')
        profile = t[b'profile'].value
        assert profile[12:24] == b'linkRGB RGB '
        if name == 'lookup-grid.psd':
            assert t[b'lookupType'].enum == b'3DLUT' and t[b'dataOrder'].enum == b'rgbOrder'
            assert t[b'tableOrder'].enum == (b'rgbOrder' if returning else b'bgrOrder')
            assert b'LUT_3D_SIZE 9' in t[b'LUT3DFileData'].value
            if returning:
                initial = PSDImage.open(Path('validation/photoshop/cases') / name)
                original = initial[1].tagged_blocks.get_data(b'clrL')
                assert t[b'LUT3DFileData'].value == original[b'LUT3DFileData'].value
                assert profile[84:100] != original[b'profile'].value[84:100]
        else:
            assert t[b'lookupType'].enum == b'deviceLinkProfile'
            assert t[b'Dthr'].value == returning
    if name == 'hue-ranges.psd':
        bounds, amounts = record('HueTarget', b'hue2').items[0]
        assert bounds == (318, 353, 16, 57 if returning else 49)
        assert amounts == (-16 if returning else 29, -36, 0)
        assert record('SelectiveTarget', b'selc').data[8][-1] == (13 if returning else -17)
    if name == 'map-stops.psd':
        g = record('GradientTarget', b'grdm')
        assert len(g.color_stops) == (5 if returning else 4)
        if returning:
            middle = g.color_stops[2]
            assert (middle.location, middle.midpoint) == (2048, 32)
            # New swatches use the nearest Photoshop working levels.
            assert tuple(middle.color) == (21846, 56797, 52941, 0)
        assert len(g.transparency_stops) == 3 and g.transparency_stops[1].opacity == (204 if returning else 153)
    if name == 'dissolve-field.psd':
        opacity = [64 if returning else 128, 127, 64, 192, 32, 224, 16, 240, 1, 254, 85, 128]
        for i, value in enumerate(opacity):
            field = layers[f'Field {i}']
            assert field.blend_mode.name == 'DISSOLVE' and field.opacity == value
            assert field.bbox == (0, i * 8, 4096, i * 8 + 8)
    if name.startswith('noise-gradient'):
        for i in range(15):
            f = record(f'Noise {i}', b'GdFl')
            g = f[b'Grad']
            seed = {0: 9052370 if returning else 9052369, 5: 0, 6: 9052370, 7: -1}.get(i, 9052369)
            assert g[b'RndS'] == seed and g[b'GrdF'].enum == b'ClNs'
            # The host drops false flags from its fill descriptors.
            assert (f[b'Dthr'].value if not host else bool(f.get(b'Dthr', False))) == (i == 13)
            assert g[b'ClrS'].enum == {11: b'HSBl', 12: b'LbCl'}.get(i, b'RGBC')
            assert g[b'Smth'] == {1: 0, 2: 1, 3: 512, 4: 4096}.get(i, 2048)
            assert g[b'ShTr'].value == (i == 10) and g[b'VctC'].value == (i == 9)
            assert list(g[b'Mnm ']) == [25 if i in (8, 9) else 0] * 4
            assert list(g[b'Mxm ']) == [75 if i in (8, 9) else 100] * 4


def verify_suite(read, phase):
    lines = read("suite.tsv").decode("utf-8-sig").splitlines()
    assert lines[0] == "PhotoSuper\t1\t" + phase
    returning = phase == "return"
    files = list(csv.DictReader(lines[1:], delimiter="\t"))
    assert len({r["file"] for r in files}) == len(files) == (54 if returning else 53)
    pdf_layers = pdf_planes = layers = channels = tif_layers = tif_planes = plate_planes = 0
    for row in files:
        name = row["file"]
        data = read("cases/" + name)
        assert len(data) == int(row["length"]) and adler32(data) == int(row["adler"])
        if name.endswith('.pdf'):
            count, planes = pdf_case(data, row, returning)
            pdf_layers += count
            pdf_planes += planes
            continue
        if name.endswith('.tif'):
            count, planes = tiff_case(data, row, returning)
            tif_layers += count
            tif_planes += planes
            continue
        doc = PSDImage.open(BytesIO(data))
        assert doc.version == (2 if name.endswith(".psb") else 1)
        assert doc.color_mode.name == row["mode"].upper()
        if name.startswith('print-'):
            plate_planes += print_case(doc, row, returning)
            continue
        flat = list(doc.descendants())
        resources = doc.image_resources
        layers += len(flat)
        blocks = [l.tagged_blocks for l in flat]
        smart = [layer for layer in flat if layer.kind == "smartobject"]
        facts = {
            "width": doc.width, "height": doc.height, "depth": doc.depth,
            "resolution": round(resources.get_data(1005).horizontal / 65536) if 1005 in resources else 72,
            "layers": len(flat), "groups": sum(l.is_group() for l in flat),
            "boards": sum(l.kind == "artboard" for l in flat),
            "masks": sum(l.has_mask() for l in flat),
            "vectors": sum(l.has_vector_mask() for l in flat),
            "text": sum(l.kind == "type" for l in flat),
            "smart": len(smart),
            "filters": sum(len(l.tagged_blocks.get_data(b"SoLd").data.get(b"filterFX", {}).get(b"filterFXList", [])) for l in smart),
            "typeTarget": sum(l.name == "TypeTarget" and l.kind == "type" for l in flat),
            "smartTarget": sum(l.name == "SmartTarget" and l.kind == "smartobject" for l in flat),
            "fills": sum(any(t in b for t in (b"vscg", b"SoCo", b"GdFl", b"PtFl")) for b in blocks),
            "effects": sum(any(k in b for k in (b"lfx2", b"lmfx", b"lfxs")) for b in blocks),
            "adjustments": sum(l.kind in ("levels", "channelmixer", "curves", "huesaturation", "exposure",
                                          "gradientmap", "selectivecolor", "colorlookup") for l in flat),
            "comps": len(resources.get_data(1065)[b"list"]) if 1065 in resources else 0,
            "paths": sum(2000 <= int(res_id) <= 2997 for res_id in resources),
            "extraChannels": len(resources.get_data(1053)) if 1053 in resources else 0,
            "timeline": int(1075 in resources),
        }
        for key, value in facts.items():
            assert int(row[key]) == value, (name, key, row[key], value)
        assert bool(int(row["frames"])) == (4000 in resources and 4001 in resources)
        assert bool(int(row["slices"])) == (1050 in resources)
        if name == "profile.psb":
            assert resources.get_data(1039)[36:40] == b"acsp"
        if name == "pattern.psd":
            assert doc.tagged_blocks.get_data(b"Patt")
        if name == "path-type.psb":
            assert doc.tagged_blocks.get_data(b"Txt2")
        if smart:
            count = {'panorama.psd': 3, 'focus-stack.psd': 2, 'hdr-merge.psd': 5}.get(name, 1)
            assert len({s.smart_object.unique_id for s in smart}) == count
            magic = {'placed-pdf.psd': b'%PDF', 'hdr-merge.psd': b'\x89PNG'}.get(name, b'8BPS')
            assert all(s.smart_object.data[:4] == magic for s in smart)
        check_controls(doc, flat, smart, name, returning)
        if name == 'pencil.psb':
            c = next(l for l in flat if l.name == 'PencilTarget').tagged_blocks.get_data(b'curv')
            assert c.is_map and c.count_map == (15 if returning else 11)
            base = np.arange(256)
            green = [base+15*np.sin(base*np.pi/255)] if returning else []
            expected = [base, base+22*np.sin(base*np.pi/255), *green, base-16*np.sin(2*base*np.pi/255)]
            np.testing.assert_array_equal(np.rint(expected), np.asarray(c.data))
        if name == 'multi-style.psd':
            f = next(l for l in flat if l.name == 'StyleTarget').tagged_blocks.get_data(b'lmfx')
            shadows = [(float(r[b'blur']), float(r[b'Opct'])) for r in f[b'dropShadowMulti']]
            assert shadows == ([(11, 62), (21, 45)] if returning else [(21, 45), (11, 62)])
            assert [float(r[b'Sz  ']) for r in f[b'frameFXMulti']] == [3, 8 if returning else 6]
        if name in ('region-16.psb', 'region-alpha.psd'):
            wide = name == 'region-16.psb'
            left = 119 if returning and wide else 116
            patch = smart[0]
            assert patch.bbox == patch.mask.bbox == (left, 58, left+126, 137)
            child = PSDImage.open(BytesIO(patch.smart_object.data))
            assert child.depth == (16 if wide else 8) and child.size == (126, 79)
            assert [l.name for l in child][1:] == (['PatchTarget', 'Highlight', 'PatchReturn']
                                                    if returning and not wide else ['PatchTarget', 'Highlight'])
            if not wide:
                group = next(l for l in flat if l.is_group())
                assert group.mask.bbox == patch.mask.bbox
                def mask_samples(layer):
                    k = next(k for k, r in enumerate(layer._record.channel_info) if r.id == -2)
                    return np.frombuffer(layer._channels[k].get_data(126, 79, 8, doc.version), np.uint8)
                np.testing.assert_array_equal(mask_samples(group), 255 - mask_samples(patch))
                if returning:
                    assert child[-1].bbox == (28, 44, 89, 50)
        if name == 'placed-pdf.psd':
            placed = smart[0].tagged_blocks.get_data(b'SoLd').data
            assert (placed[b'PgNm'], placed[b'totalPages'], placed[b'Crop']) == (2, 2, 4)
            with pikepdf.open(BytesIO(smart[0].smart_object.data)) as pages:
                assert len(pages.pages) == 2
        if name == 'camera-original.psd':
            raw = PSDImage.open(BytesIO(smart[0].smart_object.data))
            assert raw.depth == 16 and raw.version == 2
            packet = raw.image_resources.get_data(4990)
            assert packet.startswith(b'PsRW\0PhotoSuper\0')
            version, length, checksum, n, digest, _, _, _ = struct.unpack_from('>8I', packet, 16)
            header, dng = packet[48:48+length], packet[48+length:]
            assert version == 1 and crc32(header) == checksum and len(dng) == n and crc32(dng) == digest
            assert json.loads(header)['settings']['exposure'] == .4
            with tifffile.TiffFile(BytesIO(dng)) as camera:
                assert camera.pages[0].shape == (144, 224)
        if name == 'analysis.psd':
            assert doc.tagged_blocks.get_data(b'Anno')[0].data.decode('utf-16') == 'Check highlight · 高光'
            assert len(resources.get_data(1080)[b'countGroupList'][0][b'countObjectList']) == 3
            assert struct.unpack_from('>II', resources.get_data(1073)) == (3, 2)
            assert resources.get_data(4999).startswith(b'PsML\0PhotoSuper\0')
        if name == 'metadata.psd':
            assert b'PhotoSuper proof' in resources.get_data(1060) and 1028 in resources
            assert '印刷校样'.encode() in resources.get_data(1060)
        assert [l.opacity for l in flat if l.name == "Probe"] == [212]
        assert [l.bbox for l in flat if l.name == "ReturnStripe"] == ([(26, 9, 37, 14)] if returning else [])
        for layer in flat:
            if layer.name == "TypeTarget":
                expected = {"type.psd": "EDIT ME", "path-type.psb": "Arc in motion", "origin.psd": "Origin"}[name]
                if returning:
                    expected += " S" if name == "origin.psd" else " P S"
                assert layer.text == expected, (name, layer.text)
            for channel, info in zip(layer._channels, layer._record.channel_info, strict=True):
                if not channel.data:
                    continue
                bounds = layer.mask.bbox if info.id == -2 else layer.bbox
                w, h = bounds[2] - bounds[0], bounds[3] - bounds[1]
                raw = channel.get_data(w, h, doc.depth, doc.version)
                assert len(raw) == w * h * doc.depth // 8, (name, layer.name, info.id)
                channels += 1
    assert pdf_layers and pdf_planes and tif_layers and tif_planes and plate_planes == 6
    print(phase, len(files), 'documents', layers, 'PSD/PSB layers', channels, 'nonempty channels', tif_layers, 'TIFF layers', tif_planes, 'TIFF channels', plate_planes, 'printing planes', pdf_layers, 'PDF layers', pdf_planes, 'PDF channels')


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Enable assertions")
    root = Path("validation/photoshop")
    verify_suite(lambda name: (root / name).read_bytes(), "outbound")
    saved = Path('output/playwright/interop-local.html').read_text(encoding='utf-8')
    encoded = saved.split('<script type="application/json" id="saved-review">', 1)[1].split('</script>', 1)[0]
    assert '<' not in encoded
    snapshot, = json.loads(encoded)
    assert snapshot['info'] == json.loads(Path('output/playwright/interop-local.json').read_text(encoding='utf-8'))
    assert len(snapshot['images']) == snapshot['info']['measured'] == 40
    assert all(len(images) == 3 and all(src.startswith('data:image/png;base64,') for src in images)
               for name, images in snapshot['images'])
    with ZipFile("output/playwright/interop-return.zip") as archive:
        assert archive.read("Run.jsx") == (root / "Run.jsx").read_bytes()
        verify_suite(archive.read, "return")
