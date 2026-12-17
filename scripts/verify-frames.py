"""Check Photoshop animation resources, delays, play order and layer states."""
from io import BytesIO
import json
import logging
from pathlib import Path
from struct import unpack_from
import sys
from psd_tools import PSDImage
from psd_tools.psd.descriptor import DescriptorBlock

logging.disable(logging.CRITICAL)


def animation(p):
    plugins = {r.data[:4]: r.data for k, r in p.image_resources.items()
               if 4000 <= int(k) < 5000 and isinstance(r.data, bytes)}
    data = plugins[b'mani']
    assert data.startswith(b'maniIRFR')
    stop = 12 + unpack_from('>I', data, 8)[0]
    assert stop <= len(data)
    i = 12
    while i < stop:
        assert data[i:i+4] == b'8BIM'
        length = unpack_from('>I', data, i+8)[0]
        if data[i+4:i+8] == b'AnDs':
            desc = DescriptorBlock.read(BytesIO(data[i+12:i+12+length]))
            frames = {int(f[b'FrID']): f for f in desc[b'FrIn']}
            seq = desc[b'FSts'][int(desc.get(b'AFSt', 0))]
            ids = [int(x) for x in seq[b'FsFr']]
            active = int(seq.get(b'AFrm', 0))
            if b'mfri' in plugins:
                count, current, groups = unpack_from('>III', plugins[b'mfri'], 12)
                assert (len(frames), active, len(desc[b'FSts'])) == (count, current, groups), 'header'
            return ids, active, int(seq.get(b'LCnt', 0)), [int(frames[i].get(b'FrDl', 0)) for i in ids]
        i += length + 12
    raise AssertionError('missing frame index')


def check(file, s):
    p = PSDImage.open(file)
    ids, active, loop, delays = animation(p)
    assert (ids, active, loop, delays) == (s['ids'], s['active'], s['repeats'], s['delays']), 'play order or timing'
    added = '-record.' in s['filename']
    records = p._record._get_layer_info().layer_records
    for i, layer_id, visible, opacity, x, y in s['layers']:
        r = records[i]
        assert visible == int(r.flags.visible) and opacity == r.opacity, 'layer settings'
        assert (r.left, r.top) == (x, y), 'position'
        if not added:
            continue
        assert r.tagged_blocks.get_data(b'lyid') == layer_id, 'layer ID'
        rows = r.tagged_blocks.get_data(b'shmd')
        d = next(m.data for m in rows if m.key == b'mlst')
        assert int(d[b'LaID']) == layer_id, 'state ID'
        refs = [int(f) for row in d[b'LaSt'] for f in row[b'FrLs']]
        assert set(refs) == set(ids), 'state references'
        assert loop == 3 and delays[active] == 27


def main():
    if not __debug__:
        raise RuntimeError('requires Python assertions')
    root, source = map(Path, sys.argv[1:])
    for line in source.read_text().splitlines():
        s = json.loads(line)
        r = {'file': s['file'], 'verified': 0, 'layers': 0}
        try:
            if s.get('error'):
                raise ValueError(s['error'])
            if s.get('fixed') or s.get('video'):
                r['fixed' if s.get('fixed') else 'video'] = True
            else:
                assert len(s['checks']) == s['existing'] + 1
                for item in s['checks']:
                    name = item['filename']
                    assert name and Path(name).name == name
                    check(root / name, item)
                    r['verified'] += 1
                    r['layers'] += len(item['layers'])
                r['ok'] = True
        except Exception as e:
            r['error'] = repr(e)
        print(json.dumps(r))


if __name__ == '__main__':
    main()
