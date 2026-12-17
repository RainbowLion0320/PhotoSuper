"""Cross-check HDR samples and the embedded originals with psd-tools and NumPy."""
from io import BytesIO
from pathlib import Path
import sys

import numpy as np
from psd_tools import PSDImage

directory=Path('output/playwright')
def opened(label,ext='psd'):
    return PSDImage.open(directory/f'combine-{label}.{ext}')

def exposure_samples(psd):
    return np.stack([np.frombuffer(a, '>f4') for a in
                     psd._record.image_data.get_data(psd._record.header)], axis=1)

def check_master(doc):
    assert doc.size == (256,96) and doc.depth == 32 and doc.channels == 4
    assert len(doc)==6 and [l.visible for l in doc]==[False]*5+[True]
    assert all(l.kind=='smartobject' for l in doc[:-1])
    for i,layer in enumerate(doc[:-1]):
        assert layer.smart_object.data==(directory/f'ev-{i*2}.png').read_bytes()
    data=doc[-1].numpy('color')
    merged=exposure_samples(doc).reshape(96,256,4)
    np.testing.assert_array_equal(merged[:,:,:3],data)
    mask=merged[:,:,3]
    assert np.isfinite(merged).all() and np.max(data)>8
    yy,xx=np.indices((96,256))
    changed=(xx>=94)&(xx<150)&(yy>=35)&(yy<58)
    np.testing.assert_array_equal(mask,changed.astype('f4'))
    actual=2.**(-7+xx*10/255)*(.92+.16*yy/95)
    expected=actual[:,:,None]*[.8,1,.55]
    expected[(xx>=116)&(xx<128)&(yy>=35)&(yy<58)]=[.78,.018,.077]
    error=abs(np.log2(data/expected))
    assert error.max()<.05
    print('Stops p50, p99, max',np.quantile(error,[.5,.99,1]),'ghost px',int(mask.sum()))
    return merged

def verify():
    ref=check_master(opened('linear'))
    tone=opened('toned')
    inner=PSDImage.open(BytesIO(tone[-2].smart_object.data))
    assert tone.depth==16 and inner.depth==32 and inner.version==2
    np.testing.assert_array_equal(exposure_samples(inner)[:,:3],ref.reshape(-1,4)[:,:3])
    mask=np.frombuffer(tone._record.image_data.get_data(tone._record.header)[3],'>u2')/65535
    np.testing.assert_array_equal(mask,ref[:,:,3].ravel())
    signed=opened('signed','psb')
    assert signed.version==2 and signed.depth==32
    v=signed[-1].numpy('color')
    np.testing.assert_allclose(v[1:,0],np.tile([-.025,.3,5.],(19,1)))
    if '--web' in sys.argv:
        web=check_master(opened('web'))
        np.testing.assert_array_equal(web,ref)
        stats=opened('statistics')
        assert len(stats)==1 and stats[0].kind=='smartobject'
        child=PSDImage.open(BytesIO(stats[0].smart_object.data))
        assert len(child)==3 and child[-1].visible and not child[0].visible and not child[1].visible
    for path in sys.argv[1:]:
        if path.startswith('--'):
            continue
        np.testing.assert_array_equal(ref,check_master(PSDImage.open(path)))
    print('HDR, 16-bit mapping, original PSB and signed samples passed')

if __name__=='__main__':
    verify()
