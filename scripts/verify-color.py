"""Check ICC records, unmodified plate bytes and visible RGB samples without PhotoSuper."""
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
import json
import logging
from pathlib import Path
import sys

import numpy as np
from PIL import ImageCms
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
sRGB = (Path(__file__).parents[1] / 'assets/color/sRGB-v2-magic.icc').read_bytes()


@lru_cache(maxsize=24)
def transform(source, destination):
    return ImageCms.buildTransformFromOpenProfiles(
        ImageCms.getOpenProfile(BytesIO(source)), ImageCms.getOpenProfile(BytesIO(destination)),
        'RGB', 'RGB', renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
        flags=ImageCms.Flags.BLACKPOINTCOMPENSATION)


def pixels(a, b, link):
    first = a.topil(apply_icc=False)
    second = b.topil(apply_icc=False)
    if first is None or second is None:
        assert first is None and second is None
        return 0, 0
    assert a.bbox == b.bbox, (a.bbox, b.bbox)
    output = np.asarray(second.convert('RGBA')).astype(np.int16)
    alpha = np.asarray(first.convert('RGBA'))[:, :, 3].astype(np.int16)
    expected = np.asarray(ImageCms.applyTransform(first.convert('RGB'), link))
    assert np.array_equal(alpha, output[:, :, 3]), 'alpha'
    # Measure straight RGB and weight by alpha to ignore transparent bleed.
    error = np.abs(output[:, :, :3] - expected) * (alpha[:, :, None]/255.0)
    peak = float(error.max(initial=0))
    return int(np.count_nonzero(alpha)), peak


def image_data(raw):
    # Skip the file header, color mode data and the complete resource
    # section. All of the layer/mask and composite sections must match.
    i = 30 + int.from_bytes(raw[26:30], 'big')
    return raw[i+4+int.from_bytes(raw[i:i+4], 'big'):]


def check(folder, row):
    raw = Path(row['file']).read_bytes()
    before = PSDImage.open(BytesIO(raw))
    layers = list(before.descendants())
    result = dict(files=0, layers=0, exact=0, visible=0, peak=0)
    for stage in ('assign', 'discard', 'convert'):
        if not row.get(stage):
            continue
        path = folder / row[stage]
        assert path.parent == folder
        data = path.read_bytes()
        current = PSDImage.open(BytesIO(data))
        assert before.size == current.size and before.depth == current.depth
        assert before.color_mode == current.color_mode
        assert before._record.header.version == current._record.header.version
        profile = current.image_resources.get_data(1039)
        if stage == 'discard':
            assert not profile and current.image_resources.get_data(1041) == 1
        else:
            assert sha256(profile).hexdigest() == row['digest']
            assert not current.image_resources.get_data(1041)
            assert ImageCms.getProfileName(ImageCms.getOpenProfile(BytesIO(profile))).strip()
        if stage != 'convert':
            assert image_data(data) == image_data(raw), 'assignment changed plate data'
            result['exact'] += 1
        elif layers:
            saved = list(current.descendants())
            assert len(saved) == len(layers)
            for a, b in zip(layers, saved):
                assert a.kind == b.kind and a.name == b.name, (a.name, b.name, a.kind, b.kind)
                result['layers'] += 1
                if before.depth == 8 and before.color_mode == 3 and not a.is_group():
                    link = transform(before.image_resources.get_data(1039) or sRGB, profile)
                    count, peak = pixels(a, b, link)
                    result['visible'] += count
                    result['peak'] = max(peak, result['peak'])
                    assert peak <= 2.01, (a.name, peak)
        result['files'] += 1
    return result


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Python assertions are required')
    folder, rows = map(Path, sys.argv[1:3])
    for line in rows.read_text().splitlines():
        record = json.loads(line)
        if record.get('skipped'):
            continue
        result = dict(file=record['file'])
        try:
            assert record.get('ok'), record.get('error')
            result.update(check(folder, record), ok=True)
        except Exception as e:
            import traceback
            result.update(ok=False, error=repr(e), where=traceback.format_exc(limit=2))
        print(json.dumps(result))
