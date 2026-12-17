"""Read native renderer tags, placements, child layers and independent PSD channels."""
from pathlib import Path
from hashlib import sha256
import argparse
from io import BytesIO
import json
import logging
import numpy as np
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)
CODES = {'entr','kurt','maxx','avrg','medn','minn','rang','skew','stdv','summ','vari','none'}
SETS = {'RGB8','RGB16','RGB32','Grayscale8','Grayscale16','Grayscale32','CMYK8','CMYK16','Lab8','Lab16'}


def plane(layer, key):
    psd = layer._psd
    info = [int(c.id) for c in layer._record.channel_info]
    channel = layer._channels[info.index(key)]
    raw = channel.get_data(layer.width, layer.height, psd.depth, psd.version)
    dtype = {8: 'u1', 16: '>u2', 32: '>f4'}[psd.depth]
    return np.frombuffer(raw, dtype=dtype).reshape(layer.height,layer.width).astype('f8')


def channels(layer):
    return np.array([plane(layer, int(k.id)) for k in sorted(layer._record.channel_info, key=lambda k: int(k.id))])


def inspect(doc, codes, shared=False, edited=False):
    assert len(doc)==len(codes)
    assert doc.size==(128,72)
    ids = set()
    for layer,code in zip(doc,codes):
        assert layer.kind == 'smartobject' and layer.bbox == (0,0,*doc.size)
        ids.add(layer.smart_object.unique_id)
        tags = layer._record.tagged_blocks
        modern=tags.get_data(b'SoLd').data
        kind=2 if code=='none' else 3
        assert int(modern[b'Type'])==int(tags.get_data(b'PlLd').layer_type)==kind
        if code=='none':
            assert b'Impr' not in modern and b'evid' not in modern
        else:
            key=code.encode('ascii')
            assert int(modern[b'evid']).to_bytes(4,'big')==key
            assert modern[b'Impr'].classID==key and not modern[b'Impr']
    assert len(ids)==1
    data=doc[0].smart_object.data
    nested=PSDImage.open(BytesIO(data))
    assert len(nested)==8 and nested.size==doc.size
    assert (nested.depth,nested.color_mode)==(doc.depth,doc.color_mode)
    assert 4991 not in nested.image_resources
    assert sum(l.visible for l in nested)==(7 if shared and edited else 8)
    if shared and edited:
        assert nested[-1].name=='Edited' and not nested[-1].visible
    return ids.pop(),sha256(data).hexdigest(),nested


def compare(left, right, child, code, depth):
    a,b=channels(left),channels(right)
    assert a.shape==b.shape and np.isfinite(a).all()
    unit={8:1,16:257,32:1/255}[depth]
    # Fully hidden colors are immaterial in a disabled placement; compare all
    # alpha values, and RGB / device components wherever either side is visible.
    valid=np.ones_like(a,dtype=bool)
    empty=0
    if code=='none':
        valid[1:]=(a[0]!=0)|(b[0]!=0)
    if depth==32 and code in {'avrg','minn','rang'}:
        # Photoshop 27.4 stores NaN or numerical sentinels for empty stacks.
        # Only skip the affected channels, after proving absence of samples.
        gap = np.maximum.reduce([plane(l,-1) for l in child if l.visible])<.5
        bad = ~np.isfinite(b[1:]) | (np.abs(b[1:])>1e19)
        assert not (bad & ~gap).any()
        assert np.all(a[1:][bad]==0)
        valid[1:] &= ~bad
        empty=int(bad.sum())
    delta=np.abs(a[valid]-b[valid])/unit
    assert np.isfinite(delta).all()
    return {'samples':int(delta.size),'identical':int((delta==0).sum()),
            'error':float(delta.sum()),'peak':float(delta.max()),
            'mae':float(delta.mean()),'hdrEmpty':empty,'hidden':int(a.size-delta.size-empty)}


def verify(root, returned):
    records=json.loads((root/'input/cases.json').read_text('utf-8'))
    expected={t+'-'+c for t in SETS for c in CODES}|{'shared'}
    assert {a['name'] for a in records}==expected and len(records)==len(expected)
    if returned:
        assert {p.stem for p in (root/'returned').glob('*.psd')}==expected
    details=[]
    for rec in records:
        name,codes=rec['name'],rec['codes']
        shared=name=='shared'
        oldcodes=['avrg','maxx'] if shared else [rec['from']]
        oldname='shared' if shared else name.split('-')[0]+'-'+oldcodes[0]
        original=PSDImage.open(root/'source'/(oldname+'.psd'))
        before,source_hash,_=inspect(original,oldcodes,shared)
        d=PSDImage.open(root/'input'/(name+'.psd'))
        uid,digest,nested=inspect(d,codes,shared,True)
        assert uid==before and rec['hash']==digest
        assert (source_hash!=digest)==shared
        if not returned and shared:
            continue
        ref=PSDImage.open(root/('returned' if returned else 'source')/(name+'.psd'))
        after,_,_=inspect(ref,codes,shared,True)
        assert after==uid
        for j,code in enumerate(codes):
            metrics=compare(d[j],ref[j],nested,code,d.depth)
            metrics.update(name=name,code=code,depth=d.depth)
            details.append(metrics)
    result={'sourceCount':len(records),'returnedCount':len(records) if returned else 0,
            'placements':len(details),'results':details}
    for key in ('samples','identical','hdrEmpty','hidden'):
        result[key]=sum(r[key] for r in details)
    result['mae']=sum(r['error'] for r in details)/result['samples']
    result['peak']=max(r['peak'] for r in details)
    result['rendererPeak']=max(r['peak'] for r in details if r['code']!='none')
    result['rendererMean']=sum(r['error'] for r in details if r['code']!='none')/sum(
        r['samples'] for r in details if r['code']!='none')
    path=root/('verified.json' if returned else 'measured.json')
    path.write_text(json.dumps(result,indent=2,allow_nan=False),encoding='utf-8')
    print(json.dumps({k:v for k,v in result.items() if k!='results'}))
    for r in details:
        limit=2 if r['code']=='none' else 1
        assert r['peak']<=limit+1e-6, r
    return result


if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('Enable assertions')
    parser=argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    parser.add_argument('--before', action='store_true', help='compare to the original Photoshop controls')
    args=parser.parse_args()
    verify(args.directory,not args.before)
