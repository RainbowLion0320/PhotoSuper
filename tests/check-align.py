"""Read native masks, source planes and smart objects without PhotoSuper."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
from psd_tools import PSDImage

root = Path('output/playwright')


def doc(label):
    return PSDImage.open(root / f'align-{label}.psd')


def planes(layer):
    info = layer._record.channel_info
    return {item.id: channel.data for item, channel in zip(info, layer._channels) if item.id >= 0}


def check_flat(path):
    source = doc('source')
    flat = PSDImage.open(path)
    assert flat.size == (640, 260)
    assert [layer.kind for layer in flat] == ['pixel', 'pixel', 'curves', 'pixel', 'curves']
    bounds = [(0, 0, 384, 236), (128, 24, 512, 260), (256, 4, 640, 240)]
    for i, j in enumerate((0, 1, 3)):
        layer = flat[j]
        assert planes(layer) == planes(source[i])
        assert layer.name == source[i].name
        assert layer.bbox == layer.mask.bbox == bounds[i]
        assert layer.mask.background_color == 255
        assert layer.mask.topil().getextrema() == (0, 255)
        if j:
            assert flat[j+1].clipping and flat[j+1].data.is_map
    alpha = flat.topil().getchannel('A')
    assert alpha.histogram()[255] == 159744
    assert alpha.histogram()[0] == flat.width * flat.height - 159744
    print(path.name, 'exact source channels, offsets, masks, clipped curves, union coverage')


def check_curved(label):
    source = doc('smart')
    result = doc(label)
    layers = [l for l in result if l.kind == 'smartobject']
    assert len(layers) == 3
    for layer, old in zip(layers, source):
        assert layer.mask and layer.mask.topil().size == layer.mask.size
        smart = layer.smart_object
        assert smart.unique_id == old.smart_object.unique_id
        assert sha256(smart.data).digest() == sha256(old.smart_object.data).digest()
        assert PSDImage.open(BytesIO(smart.data)).size == (384, 236)
        warp = smart._config.data[b'quiltWarp']
        assert int(warp[b'deformNumCols']) == 25 and int(warp[b'deformNumRows']) == 19
        points = warp[b'customEnvelopeWarp'][b'meshPoints']
        assert len(points[b'Hrzn']) == len(points[b'Vrtc']) == 475
    print(label, result.size, 'three embedded sources, three native warp meshes and masks')


def check_focus():
    src = doc('focus')
    stack = doc('stack')
    assert stack[0].is_group() and stack[0].mask
    assert stack[0][0].mask.bbox == (0, 4, 320, 154)
    assert stack[0][0].mask.topil().getextrema() == (255, 255)
    for candidate in [stack, doc('focus-browser')]:
        mask = candidate[1].mask.topil()
        assert mask.getpixel((45, 76)) == 0 and mask.getpixel((262, 94)) == 255
        rendered = candidate.topil()
        for i, x in enumerate((45, 262)):
            for y in range(40, 120):
                assert rendered.getpixel((x, y))[:3] == src[i].topil().getpixel((x, y))[:3]
        assert rendered.mode == 'RGB' or rendered.getchannel('A').getextrema() == (255, 255)
    print('Focus, editable group mask, original mask and merged details')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError("Enable assertions")
    for file in ['align-auto.psd', 'align-browser.psd']:
        check_flat(root / file)
    for arg in sys.argv[1:]:
        check_flat(Path(arg))
    check_curved('cylindrical')
    check_curved('sphere')
    check_focus()
