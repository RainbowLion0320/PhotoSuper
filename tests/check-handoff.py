"""Read every layer, mask, alpha and process/spot plane independently using psd-tools."""
import json
import logging
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES

logging.getLogger('psd_tools').setLevel(logging.ERROR)
# Leave the extended display information resource as opaque bytes.
TYPES.pop(1074, None)

def planes(psd):
    depth = psd.depth
    assert depth == 16
    for layer in psd.descendants():
        for data, info in zip(layer._channels, layer._record.channel_info, strict=True):
            r = layer.mask if info.id == -2 else layer
            raw = data.get_data(r.width, r.height, depth, psd.version)
            yield (layer.name, int(info.id)), np.frombuffer(raw, dtype='>u2')
    for i, raw in enumerate(psd._record.image_data.get_data(psd._record.header)):
        yield (None, i), np.frombuffer(raw, dtype='>u2')

def check(base, dest):
    a, b = PSDImage.open(base), PSDImage.open(dest)
    assert a.size == b.size == (12, 6)
    assert a.channels == b.channels == 5 and a.version == b.version
    assert a.image_resources.tobytes() == b.image_resources.tobytes()
    counts = dict(layerSamples=0, mergedSamples=0, changedPlanes=0, samples=0)
    changed = set()
    for (name, before), (other, after) in zip(planes(a), planes(b), strict=True):
        assert name == other
        # Use two integer rescalings, independent of the editor's bitwise rule.
        level = (before.astype('int64') * 32768 + 32767) // 65535
        expected = (level * 65535 + 16384) // 32768
        assert np.array_equal(after, expected), name
        n = int(np.count_nonzero(before != after))
        counts['samples'] += len(before)
        counts['layerSamples' if name[0] else 'mergedSamples'] += n
        if n:
            changed.add(name)
            counts['changedPlanes'] += 1
    assert ('颜色 Δ', -2) in changed and ('颜色 Δ', -1) in changed and (None, 4) in changed
    return counts

if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        script = """
import './cli/engine.js'
import { writeFileSync } from 'node:fs'
import { sample16 } from './tests/handoff-fixture.js'
import { photoshopCopy16 } from './core/psd-handoff.js'
for (const psb of [false, true]) {
  const original = sample16(psb)
  const ext = psb ? '.psb' : '.psd'
  const base = process.argv[1] + '/'
  writeFileSync(base + 'source' + ext, original)
  const { bytes, stats } = photoshopCopy16(original)
  writeFileSync(base + 'delivery' + ext, bytes)
  writeFileSync(base + 'stats' + ext + '.json', JSON.stringify(stats))
}
"""
        subprocess.run(['node', '--input-type=module', '-e', script, tmp],
                       cwd=Path(__file__).resolve().parents[1], check=True)
        for ext in ('.psd', '.psb'):
            root = Path(tmp)
            report = check(root / ('source' + ext), root / ('delivery' + ext))
            assert json.loads((root / ('stats' + ext + '.json')).read_text()) == report
            print(ext, report)
