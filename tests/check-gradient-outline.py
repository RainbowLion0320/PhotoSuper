"""Check the legacy and current pattern scales and per-channel stroke dithering."""
from pathlib import Path
import logging
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
total = 0
for legacy in ('true', 'false'):
    def read(prefix):
        d = PSDImage.open(root / f'{prefix}-{legacy}.psd')
        assert d.depth == 8 and d.size == (32, 24)
        assert len(d) == 2 and d[1].kind == 'shape' and d[1].has_vector_mask()
        assert b'vstk' in d[1].tagged_blocks and b'vscg' in d[1].tagged_blocks
        merged = d._record.image_data.get_data(d._record.header)
        assert len(set(merged[0])) >= 10
        return merged, [[c.data for c in layer._channels] for layer in d], d[1].tagged_blocks.get_data(b'vstk')

    source = read('source')
    returned = read('rebuilt')
    assert source == returned
    total += sum(len(v) for v in source[0])
print('Two pattern scales, all native layers and strokes retained, merged samples exact', total)
