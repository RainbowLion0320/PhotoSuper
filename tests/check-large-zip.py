"""Generate composite ZIPs independently and verify every sample after CLI edits."""
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
import subprocess
import json

import numpy as np
from psd_tools import PSDImage
from psd_tools.constants import Compression
from psd_tools.compression import compress


def run(folder, version, depth, prediction, wide=False):
    w, h = (18033, 25) if wide else (401, 227)
    rng = np.random.default_rng(depth)
    dtype = {8: 'u1', 16: '>u2', 32: '>f4'}[depth]
    maximum = 1 if depth == 32 else 2**depth-1
    a = (rng.random((3*h, w))*maximum).astype(dtype)
    codec = Compression.ZIP_WITH_PREDICTION if prediction else Compression.ZIP
    header = pack('>4sH6xHIIHH', b'8BPS', version, 3, h, w, depth, 3)
    src = folder / ('source.psd' if version == 1 else 'source.psb')
    dst = folder / ('edited' + src.suffix)
    src.write_bytes(header + bytes(12 if version == 1 else 16) + pack('>H', codec)
                    + compress(a.tobytes(), codec, w, 3*h, depth, version))
    assert PSDImage.open(src).size == (w, h)
    x, y = w - 35, h - 22
    ops = [dict(op="rect", x=4, y=3, width=18, height=7, color="#ffffff")]
    cmd = ['node', 'cli/index.js', 'large', str(src), '--region', f'{x},{y},32,19',
           '--write-back', '--ops', json.dumps(ops), '-o', str(dst)]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, check=True)
    change = json.loads(result.stdout)['change']
    assert change['kind'] == 'merged'
    out = PSDImage.open(dst)
    assert out.size == (w, h) and out.depth == depth and out._record.header.version == version
    values = out._record.image_data.get_data(out._record.header)
    expected = a.reshape(3, h, w)
    expected[:, y+3:y+10, x+4:x+22] = maximum
    actual = np.frombuffer(b''.join(values), dtype=dtype).reshape(expected.shape)
    np.testing.assert_array_equal(actual, expected, err_msg=f'{version} {depth} {prediction} {wide}')
    dst.unlink()
    return a.size


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError("Enable assertions")
    with TemporaryDirectory() as tmp:
        cases = [(v, d, p) for v in (1, 2) for d in (8, 16, 32) for p in (False, True)]
        cases.extend([(1, 32, True, True), (2, 32, True, True)])
        count = sum(run(Path(tmp), *args) for args in cases)
        print(len(cases), 'ZIP composites checked,', count, 'samples')
