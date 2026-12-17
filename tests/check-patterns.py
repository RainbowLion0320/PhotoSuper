"""After the browser pattern flow, independently decode PAT and PSD tiles with psd-tools."""
from pathlib import Path
import struct

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.patterns import Pattern

folder = Path('output/playwright')


def library(p):
    with p.open('rb') as stream:
        magic, version, count = struct.unpack('>4sHI', stream.read(10))
        assert magic == b'8BPT' and version == 1
        result = [Pattern.read(stream) for _ in range(count)]
        tail = stream.read()
        if tail:
            assert tail[:8] == b'8BIMphry'
            assert len(tail) == 12 + struct.unpack('>I', tail[8:12])[0]
        return result


def plates(p):
    y, x, bottom, right = p.data.rectangle
    assert tuple(p.point) == (bottom-y, right-x)
    return np.stack([np.frombuffer(c.get_data(), dtype=np.uint8).reshape(bottom-y, right-x)
                     for c in p.data.channels if c.is_written], axis=-1)


input_patterns = library(folder / 'weave.pat')
exported = library(folder / 'all-patterns.pat')
doc = PSDImage.open(folder / 'ui-pattern.psd')
blocks = doc._record.layer_and_mask_information.tagged_blocks
patterns = blocks.get_data(b'Patt')
assert len(exported) == len(patterns) == 10
assert len(input_patterns) == 9 and len(doc) == 2
layer = doc[-1]
assert layer.kind == 'patternfill'
fill = layer.tagged_blocks.get_data(b'PtFl')
assert fill[b'Ptrn'][b'Idnt'].value.rstrip('\0') == input_patterns[5].pattern_id
assert fill[b'Ptrn'][b'Nm  '].value.rstrip('\0') == '织纹 6'
assert fill[b'Lnkd'] and float(fill[b'Scl ']) == 210 and float(fill[b'Angl']) == 29
assert abs(float(fill[b'phase'][b'Hrzn'])-42) <= 1 and abs(float(fill[b'phase'][b'Vrtc'])-19) <= 1
first = patterns[0]
assert first.name.rstrip('\0') == '局部纹理'
assert abs(first.point[0]-69) <= 1 and abs(first.point[1]-79) <= 1
for a, b in zip(patterns, exported):
    assert a.pattern_id == b.pattern_id and a.name == b.name
    np.testing.assert_array_equal(plates(a), plates(b))
checked = 0
for n, p in enumerate(input_patterns):
    ary = plates(p)
    np.testing.assert_array_equal(ary, plates(patterns[n+1]))
    h, w, _ = ary.shape
    y, x = np.indices((h, w))
    k = (x*7+y*13+n*3) % 37
    expected = np.stack([k*5+(n % 4)*15, np.full_like(k, 100+n*12), 241-k*4,
                         np.where(k < 4, 0, np.where(k < 12, 146, 255))], axis=-1)
    np.testing.assert_array_equal(ary, expected)
    checked += ary.size
raw = (folder/'gimp-03.pat').read_bytes()
pos, version, w, h, size, magic = struct.unpack('>5I4s', raw[:24])
assert (version, size, magic) == (1, 4, b'GPAT')
np.testing.assert_array_equal(np.frombuffer(raw[pos:], dtype=np.uint8).reshape(h, w, 4), plates(input_patterns[2]))
print('Native PtFl, phase, scale, angle, selection capture, PAT, GPAT, all', checked, 'RGBA samples verified.')
