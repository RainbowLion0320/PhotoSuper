"""Validate shared smart renderers, saved child edits and instance-specific reset."""
from pathlib import Path
from io import BytesIO
import sys
import numpy as np
from psd_tools import PSDImage

root = Path('output/playwright')
samples = [
    ('both', ['avrg', 'medn'], [7, 7], [[96, 159, 72], [74, 181, 72]]),
    ('refreshed', ['avrg', 'medn'], [8, 8], [[116, 139, 63], [82, 173, 67]]),
    ('removed', [None, 'medn'], [8, 8], [[255, 0, 0], [82, 173, 67]]),
    ('to-recipe', [None, None], [8, 9], [[255, 0, 0], [82, 173, 67]]),
]


def verify(folder):
    outputs = []
    for name, codes, counts, pixels in samples:
        doc = PSDImage.open(folder / ('native-' + name + '.psd'))
        assert (doc.width, doc.height, len(doc)) == (96, 80, 2)
        assert len({l.smart_object.unique_id for l in doc}) == (2 if name=='to-recipe' else 1)
        for i, layer in enumerate(doc):
            assert layer.kind=='smartobject'
            block = layer._record.tagged_blocks.get_data(b'SoLd').data
            assert int(block[b'Type']) == (3 if codes[i] else 2)
            if codes[i]:
                assert int(block[b'evid']).to_bytes(4,'big') == codes[i].encode()
                assert block[b'Impr'].classID == codes[i].encode()
            child = PSDImage.open(BytesIO(layer.smart_object.data))
            assert len(child) == counts[i]
            assert (4991 in child.image_resources) == (counts[i]==9)
            if counts[i]>=8:
                assert child[7].name=='red sample'
            plane = np.zeros((80,96,4), np.int16)
            plane[layer.top:layer.bottom,layer.left:layer.right] = np.array(layer.topil().convert('RGBA'))
            assert np.max(abs(plane[5,7,:3]-pixels[i]))<=1
            outputs.append(plane)
    return np.stack(outputs)


if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    current=verify(root)
    if len(sys.argv)>1:
        delta=np.abs(verify(Path(sys.argv[1]))-current)
        assert delta.max()<=1
        print('Photoshop round-trip',delta.size,'samples, peak',delta.max())
    print('Four browser files, eight placements, native recompute, shared reset and recipe fork verified')
