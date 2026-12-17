"""Compare raw channel hashes with the official OpenEXR Python package."""
import sys
import json
from hashlib import sha256
import numpy as np
import OpenEXR

total = samples = exact = skipped = failed = levels = 0
for line in sys.stdin:
    result = json.loads(line)
    path = result['path']
    total += 1
    try:
        if result.get('error'):
            raise ValueError(result['error'])
        assert result['original'], 'original file mismatch'
        levels += result['levels']
        if result.get('skipped'):
            skipped += 1
            print(path, 'Selective update unavailable', result['skipped'])
        else:
            assert result['unchanged'], 'unmodified selected view changed bytes'
        with OpenEXR.File(path, separate_channels=True) as d:
            assert sum(len(p.channels) for p in d.parts) == len(result['channels'])
            for c in result['channels']:
                channel = d.channels(c['part'])[c['name']]
                # Some binding revisions allocate a full-size array, newer
                # ones allocate the subsampled shape. The data window and
                # sampling rates give the count independently of either.
                first, last = d.header(c['part'])['dataWindow']
                width, height = last - first + 1
                expected = (int(width) // channel.xSampling) * (int(height) // channel.ySampling)
                pixels = channel.pixels.ravel()[:expected]
                assert pixels.size == expected
                assert expected == c['samples']
                assert pixels.dtype == np.dtype(['uint32','float16','float32'][c['type']])
                samples += expected
                digest = sha256(pixels.astype(pixels.dtype.newbyteorder('<'), copy=False).tobytes()).hexdigest()
                if digest != c['sha']:
                    raise ValueError('sample hash differs for part '+str(c['part'])+' channel '+c['name'])
        exact += 1
    except Exception as ex:
        failed += 1
        print(path, type(ex).__name__, str(ex))
print('Files', total, 'levels decoded', levels, 'base samples', samples,
      'all channels exact', exact, 'selective update skipped', skipped, 'errors', failed)
if failed or not total:
    sys.exit(1)
