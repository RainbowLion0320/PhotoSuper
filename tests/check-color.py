"""Read the browser color-management flow with independent PSD and ICC libraries."""
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms
from psd_tools import PSDImage

folder = Path('output/playwright')
profiles = Path('assets/color')
p3, adobe, srgb, gray = [(profiles / (name+'.icc')).read_bytes() for name in
                         ['DisplayP3-v4', 'AdobeCompat-v2', 'sRGB-v2-magic', 'sGrey-v4']]
source, result, mono = [PSDImage.open(folder / ('color-'+name+'.psd')) for name in
                        ['assigned', 'converted', 'gray']]
for psd, icc in [(source, p3), (result, adobe), (mono, gray)]:
    assert psd.image_resources.get_data(1039) == icc
    assert psd.size == (1536, 1024)
assert mono.color_mode == 1 and len(mono) == 1
assert source.color_mode == result.color_mode == 3
shape = lambda p: [(x.name, x.kind, x.bbox, x.text if x.kind == 'type' else None) for x in p.descendants()]
assert shape(source) == shape(result)
assert sum(x.kind == 'type' for x in result.descendants()) == 5
link = ImageCms.buildTransformFromOpenProfiles(
    ImageCms.getOpenProfile(BytesIO(p3)), ImageCms.getOpenProfile(BytesIO(adobe)),
    'RGB', 'RGB', renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
    flags=ImageCms.Flags.BLACKPOINTCOMPENSATION)
expected = np.asarray(ImageCms.applyTransform(source[0].topil(apply_icc=False).convert('RGB'), link))
actual = np.asarray(result[0].topil(apply_icc=False).convert('RGB'))
assert np.array_equal(expected, actual)
def check_export(name, icc):
    im = Image.open(folder / ('color-'+name))
    assert im.info['icc_profile'] == icc and im.size == source.size
    return np.asarray(im.convert('RGB'))
check_export('native.jpg', p3)
check_export('web.webp', srgb)
plain = check_export('preview.png', srgb)
overlay = check_export('warning.png', srgb)
changed = np.count_nonzero(np.any(plain != overlay, axis=-1))
assert 10000 < changed < source.width * source.height / 2
print('ok', len(shape(result)), 'layers, exact landscape RGB,', changed, 'gamut warning pixels, 4 tagged exports')
