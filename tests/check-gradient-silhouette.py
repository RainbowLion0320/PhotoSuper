"""An old shape cache and the merged result have independent grain."""
from pathlib import Path
import logging
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
root = Path(sys.argv[1])
for height in (10, 12, 15):
    def read(prefix):
        d = PSDImage.open(root / f'{prefix}-{height}.psd')
        assert d.depth == 8 and d.channels == 4 and d.size == (16, height)
        assert len(d) == 2 and d[1].kind == 'shape' and d[1].has_vector_mask()
        assert d[1].tagged_blocks.get_data(b'GdFl')[b'Dthr']
        planes = d._record.image_data.get_data(d._record.header)
        assert min(planes[3]) < max(planes[3]) == 255
        return planes, [[c.data for c in layer._channels] for layer in d]

    assert read('source') == read('rebuilt')
print('Three translucent shapes, 12 merged planes and 24 layer channels unchanged')
