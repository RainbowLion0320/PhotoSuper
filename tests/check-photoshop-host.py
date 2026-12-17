"""Independently check two real Run.jsx result directories, without launching Photoshop.

Run from the repository root. The first directory must be a complete outbound
run. The second must use the archive built by Review.html from the first run.
Only use the test files from the synthetic kit. This is not a rendering test.
"""
import argparse
from collections import Counter
import csv
from io import BytesIO
import json
import logging
from pathlib import Path
import runpy
import struct
from xml.etree import ElementTree
import zlib

import numpy as np
import pikepdf
import psdtags
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
import tifffile

HERE = Path(__file__).resolve().parent
KIT = HERE.parent / 'validation/photoshop'
controls = runpy.run_path(str(HERE / 'check-interop.py'))['check_controls']
animation = runpy.run_path(str(HERE.parent / 'scripts/verify-frames.py'))['animation']
logging.disable(logging.CRITICAL)


def private_stream(stream, count):
    """Check the actual DEFLATE end and the Adler-32 trailer separately."""
    if stream.get('/Filter') != pikepdf.Name('/FlateDecode'):
        return stream.read_bytes()
    b = stream.read_raw_bytes()
    assert len(b) > 2 and (b[0] & 15) == 8 and b[0] >> 4 <= 7
    assert not b[1] & 32 and int.from_bytes(b[:2], 'big') % 31 == 0
    inflater = zlib.decompressobj(-15)
    data = inflater.decompress(b[2:], 64 << 20)
    assert inflater.eof and not inflater.unconsumed_tail
    trailer = zlib.adler32(data).to_bytes(4, 'big')
    if inflater.unused_data != trailer:
        # Some PS 27.4 private streams stop immediately before the first NUL
        # in the checksum. Never accept other truncation or a bad checksum.
        assert b'\0' in trailer and inflater.unused_data == trailer.split(b'\0', 1)[0]
        count['shortAdlerTrailers'] += 1
    return data


def containers(file, spec, returning, saved, count):
    if file.suffix == '.tif':
        prefix = 'tiff'
        with tifffile.TiffFile(file) as tif:
            assert len(tif.pages) == 1
            p = tif.pages[0]
            assert (p.imagewidth, p.imagelength) == (spec['width'], spec['height'])
            assert p.bitspersample == spec['depth']
            assert np.isfinite(p.asarray()).all()
            data = p.tags[37724].value
    else:
        prefix = 'pdf'
        with pikepdf.open(file) as pdf:
            assert len(pdf.pages) == 1 and not pdf.attachments
            private = pdf.pages[0].PieceInfo.AdobePhotoshop.Private
            im = private.CompositeImage
            assert (im.Width, im.Height) == (spec['width'], spec['height'])
            assert im.BitsPerComponent == spec['depth']
            assert private_stream(im, count)
            body = private_stream(private.StandardImageFileData, count)
            assert len(body) == private.StandardImageFileLength
            data = b'Adobe Photoshop Document Data Block\0' + body
    layers = psdtags.TiffImageSourceData.frombytes(data).layers
    assert len(layers) == spec['layers']
    marker(layers, returning, saved)
    keys = [t.key.name for layer in layers for t in layer.info]
    assert keys.count('TYPE_TOOL_OBJECT_SETTING') == spec['text']
    assert keys.count('SMART_OBJECT_LAYER_DATA') == spec['smart']
    count[prefix + 'Layers'] += len(layers)
    for layer in layers:
        for ch in layer.channels:
            if ch.data is not None and ch.data.size:
                assert np.isfinite(ch.data).all()
                count[prefix + 'Channels'] += 1


def marker(layers, returning, saved):
    assert [l.opacity for l in layers if l.name == ('PS-Verified' if saved else 'Probe')] == [
        163 if saved else 212
    ]
    assert sum(l.name == 'ReturnStripe' for l in layers) == int(returning)


def check_print(doc, name, saved, count):
    original = PSDImage.open(KIT / 'cases' / name)
    assert doc.size == (original.size[::-1] if saved else original.size)
    assert (doc.channels, doc.depth) == (original.channels, original.depth)

    def planes(p):
        for data in p._record.image_data.get_data(p._record.header):
            raw = np.frombuffer(data, dtype=np.uint8)
            yield (np.unpackbits(raw) if p.depth == 1 else raw).reshape(p.height, p.width)

    for src, actual in zip(planes(original), planes(doc), strict=True):
        np.testing.assert_array_equal(np.rot90(src, -1) if saved else src, actual)
        count['printPlanes'] += 1
    # Ink preview metadata can change even when the printing planes match.
    before, after = (p._record.color_mode_data.value for p in (original, doc))
    if before != after:
        assert name == 'print-duotone.psd'
        assert len(before) == len(after) == 524
        assert before[:6] == after[:6] and before[12:16] == after[12:16] and before[22:] == after[22:]
        for offset in (6, 16):
            rgb = [struct.unpack_from('>3H', b, offset) for b in (before, after)]
            assert max(abs(x - y) for x, y in zip(*rgb, strict=True)) <= 1
        count['duotonePreviewChanges'] += 1


def check_text(doc, layers, name, returning, saved):
    base = {'type.psd': 'EDIT ME', 'path-type.psb': 'Arc in motion', 'origin.psd': 'Origin'}
    if name not in base:
        return
    text = base[name]
    if returning:
        text += ' S' if name == 'origin.psd' else ' P S'
    if saved:
        text += ' P'
    layer = layers['TypeTarget']
    assert layer.kind == 'type' and layer.text == text
    if name == 'path-type.psb':
        assert layers['Warp'].text == 'BOOK'
        root = doc.tagged_blocks.get_data(b'Txt2')
        index = int(layer._data.text_data[b'TextIndex'])
        assert 0 <= index < len(root['1']['1'])
        frame = int(root['1']['1'][index]['1']['0'][0]['0'])
        assert 0 <= frame < len(root['0']['8']['0'])
        path = root['0']['8']['0'][frame]['0']
        assert int(path['2']['0']) == 2
        assert list(path['1']['0']) == [0, 0, 40, -46, 76, -41, 121, 0, 121, 0, 169, 33, 210, 33, 250, 2]
        style = layer.engine_dict['StyleRun']['RunArray'][0]['StyleSheet']['StyleSheetData']
        assert float(style['FontSize']) == 22


def records(doc, layers, name, returning, saved, scale):
    def data(layer, tag):
        return layers[layer].tagged_blocks.get_data(tag)

    if name == 'metadata.psd':
        xmp = ElementTree.fromstring(doc.image_resources.get_data(1060))
        namespaces = {'dc': 'http://purl.org/dc/elements/1.1/',
                      'rdf': 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'}
        entries = xmp.findall('.//dc:title/rdf:Alt/rdf:li', namespaces)
        assert len(entries) == 3
        assert {li.attrib['{http://www.w3.org/XML/1998/namespace}lang']: li.text for li in entries} == {
            'x-default': 'PhotoSuper proof', 'zh-CN': '印刷校样', 'x-photosup': 'PhotoSuper proof'
        }
    if name in ('analysis.psd', 'exr-parts.psd'):
        key, rid = ((b'photoSuper_measurementLog', 4999) if name == 'analysis.psd'
                    else (b'photoSuper_lightSource', 4992))
        original = PSDImage.open(KIT / 'cases' / name).image_resources.get_data(rid)
        ext = doc.tagged_blocks.get_data(b'extn')[b'generatorSettings']
        assert ext[b'photosuper'][key].value == original
        if rid in doc.image_resources:
            assert doc.image_resources.get_data(rid) == original
    if name == 'analysis.psd':
        assert doc.tagged_blocks.get_data(b'Anno')[0].data.decode('utf-16') == 'Check highlight · 高光'
        assert len(doc.image_resources.get_data(1080)[b'countGroupList'][0][b'countObjectList']) == 3
        assert struct.unpack('>IIHffhhHffhh', doc.image_resources.get_data(1073)) == (
            3, 2, 14, 86.5, 84.5, -1, 8, 14, 75.5, 152.5, -1, 8)
    if name == 'origin.psd':
        assert doc.image_resources.get_data(1074) == scale
    if name == 'pencil.psb':
        c = data('PencilTarget', b'curv')
        # Adobe may omit the identity channel in its map.
        maps = dict(zip([i for i in range(4) if c.count_map & (1 << i)], c.data, strict=True))
        assert c.is_map and set(maps) - {0} == ({1, 2, 3} if returning else {1, 3})
        base = np.arange(256)
        for i, y in enumerate([base, base + 22*np.sin(base*np.pi/255),
                               base + 15*np.sin(base*np.pi/255), base - 16*np.sin(2*base*np.pi/255)]):
            if i in maps:
                np.testing.assert_array_equal(np.rint(y), maps[i])
    if name == 'frames.psd':
        ids, active, loop, delays = animation(doc)
        assert (ids, active, loop, delays) == ([1, 3, 4, 5, 2], 0, 0, [10, 10, 10, 10, 30])
        assert any(m.key == b'mlst' for m in data('Orbit', b'shmd'))
    if name == 'comps.psd':
        assert len(doc.image_resources.get_data(1065)[b'list']) == 2
        assert any(m.key == b'cmls' for m in data('Surface', b'shmd'))
    if name == 'profile.psb':
        assert doc.image_resources.get_data(1039)[36:40] == b'acsp'
    if name == 'multi-style.psd':
        fx = data('StyleTarget', b'lmfx')
        assert [int(f[b'Sz  ']) for f in fx[b'frameFXMulti']] == [3, 8 if returning else 6]
        assert [int(f[b'blur']) for f in fx[b'dropShadowMulti']] == ([11, 21] if returning else [21, 11])
    if name == 'region-alpha.psd':
        child = PSDImage.open(BytesIO(layers['MaskedInset'].smart_object.data))
        assert [l.bbox for l in child if l.name == 'PatchReturn'] == ([(28, 44, 89, 50)] if returning else [])


def psd(file, spec, returning, saved, count, scale):
    name = file.name
    doc = PSDImage.open(file)
    assert doc.version == (2 if file.suffix == '.psb' else 1)
    assert doc.depth == spec['depth'] and doc.color_mode.name == spec['mode'].upper()
    if name.startswith('print-'):
        check_print(doc, name, saved, count)
        return
    assert doc.size == (spec['width'], spec['height'])
    flat = list(doc.descendants())
    layers = {l.name: l for l in flat}
    smart = [l for l in flat if l.kind == 'smartobject']
    marker(flat, returning, saved)
    assert len(flat) == spec['layers']
    assert len(smart) == spec['smart']
    assert sum(l.is_group() for l in flat) == spec['groups']
    assert sum(l.kind == 'type' for l in flat) == spec['text']
    assert sum(l.has_vector_mask() for l in flat) == spec['vectors']
    assert sum(l.kind == 'artboard' for l in flat) == spec['boards']
    assert sum(l.has_mask() and (not l._record.mask_data.flags.user_mask_from_render or
               any(c.id == -3 for c in l._record.channel_info)) for l in flat) == spec['masks']
    if returning:
        assert layers['ReturnStripe'].bbox == (26, 9, 37, 14)
    check_text(doc, layers, name, returning, saved)
    controls(doc, flat, smart, name, returning, host=True, adobe_saved=saved)
    if name == 'map-stops.psd' and returning:
        ramp = layers['GradientTarget'].tagged_blocks.get_data(b'grdm')
        count['stopMaxDelta'] = max(abs(a-b) for a, b in zip(
            ramp.color_stops[2].color, (21846, 56797, 52941, 0), strict=True))
    records(doc, layers, name, returning, saved, scale)
    count['psdLayers'] += len(flat)
    for layer in flat:
        for channel, info in zip(layer._channels, layer._record.channel_info, strict=True):
            if not channel.data:
                continue
            rect = layer._record.mask_data if info.id < -1 else layer._record
            w, h = (rect.real_width, rect.real_height) if info.id == -3 else (rect.width, rect.height)
            pixels = channel.get_data(w, h, doc.depth, doc.version)
            assert len(pixels) == w * h * doc.depth // 8, (name, layer.name, info.id)
            count['psdChannels'] += 1


def verify(folder, returning, scale):
    report = json.loads((folder / 'report.json').read_text(encoding='utf-8-sig'))
    assert report['phase'] == ('return' if returning else 'outbound')
    assert 'SIMULATION' not in report['photoshop'].upper()
    lines = (KIT / 'suite.tsv').read_text(encoding='utf-8-sig').splitlines()
    names = {r['file'] for r in csv.DictReader(lines[1:], delimiter='\t')}
    if returning:
        names.add('origin.psd')
    assert len(names) == len(report['rows']) and {r['file'] for r in report['rows']} == names
    results = {}
    for saved in (False, True):
        key = 'saved' if saved else 'inputs'
        count = Counter()
        for row in report['rows']:
            file = folder / key / row['file']
            try:
                assert row['stage'] == 'done' and not row.get('error')
                assert all(row['steps'][k] for k in ('open', 'edit', 'save', 'reopen', 'persist', 'resume'))
                assert not row['differences'] and not row['unchecked']
                if saved:
                    assert file.stat().st_size == row['savedBytes']
                else:
                    data = file.read_bytes()
                    assert zlib.adler32(data) == row['adler']
                    if not returning:
                        assert data == (KIT / 'cases' / file.name).read_bytes()
                if file.suffix in ('.tif', '.pdf'):
                    containers(file, row['before'], returning, saved, count)
                else:
                    psd(file, row['before'], returning, saved, count, scale)
                count['files'] += 1
            except Exception as exc:
                raise AssertionError(str(file)) from exc
        results[key] = dict(count)
    return results


def edits(folder):
    """Read the actual copies made by photoshop-native.jsx after editing in Photoshop."""
    def doc(name):
        image = PSDImage.open(folder / (name + '.psd'))
        assert image.version == 1
        assert image.size == ((506, 216) if name == 'artboards' else (312, 192))
        names = {layer.name for layer in image.descendants()}
        assert {'PS-Verified', 'ReturnStripe'} <= names
        return image

    def layer(image, name):
        result, = [v for v in image.descendants() if v.name == name]
        return result

    curve = layer(doc('adjustments'), 'Curve')
    assert curve.kind == 'curves' and curve.data.data == [[(18, 0), (166, 128), (247, 255)]]
    masks = doc('masks')
    surface = layer(masks, 'Surface')
    assert surface.mask.parameters.user_mask_density == 204 and surface.vector_mask.disabled
    assert list(masks.image_resources.get_data(1045)) == ['Native Alpha\0']
    fx = layer(doc('multi-style'), 'StyleTarget').tagged_blocks.get_data(b'lmfx')
    assert [int(s[b'Sz  ']) for s in fx[b'frameFXMulti']] == [3, 9]
    assert len(fx[b'dropShadowMulti']) == 2
    smart = layer(doc('region-alpha'), 'MaskedInset').smart_object
    child = PSDImage.open(BytesIO(smart.data))
    assert len(child) == 4 and layer(child, 'NativePatch').opacity == 153
    target = layer(doc('embedded'), 'SmartTarget')
    blur, = target.tagged_blocks.get_data(b'SoLd').data[b'filterFX'][b'filterFXList']
    assert abs(float(blur[b'Fltr'][b'Rds ']) - 2.4) < 0.01
    comps = doc('comps').image_resources.get_data(1065)[b'list']
    assert [c[b'Nm  '].value.rstrip('\0') for c in comps] == ['Landscape', 'Native Alt']
    boards = doc('artboards')
    assert layer(boards, 'Wide').kind == layer(boards, 'Tall').kind == 'artboard'
    assert layer(layer(boards, 'Tall'), 'Twin').opacity == 153
    return {'files': 7, 'blueCurveMidpoint': 166, 'userMaskDensity': 204, 'secondStrokePx': 9,
            'nestedOpacity': 153, 'blurRadius': 2.4, 'secondComp': 'Native Alt', 'boardOpacity': 153}


def main():
    if not __debug__:
        raise RuntimeError('Enable assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('outbound', type=Path)
    parser.add_argument('returned', type=Path)
    parser.add_argument('--edits', type=Path, help='Optional native-edits directory from photoshop-native.jsx')
    args = parser.parse_args()
    # psd-tools 1.28 cannot decode the Dcmn/Idnt action reference inside
    # Adobe's scale. Read this one resource as bytes and verify it explicitly.
    TYPES.pop(1074, None)
    origin = PSDImage.open(args.outbound / 'saved/origin.psd')
    assert [l.name for l in origin] == ['OriginTarget', 'TypeTarget'] and origin[1].text == 'Origin'
    scale = origin.image_resources.get_data(1074)
    assert b'measurementScale' in scale
    assert b'pixelLengthlong' + struct.pack('>I', 25) in scale
    assert b'logicalLengthdoub' + struct.pack('>d', 10) in scale
    assert b'logicalUnitsTEXT' + struct.pack('>I', 3) + 'mm\0'.encode('utf-16-be') in scale
    result = {'outbound': verify(args.outbound, False, scale), 'return': verify(args.returned, True, scale)}
    if args.edits:
        result['nativeEdits'] = edits(args.edits)
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
