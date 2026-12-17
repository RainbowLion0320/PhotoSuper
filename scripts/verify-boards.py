"""Read native artboard rectangles, IDs, guides, layer contents and text with psd-tools."""
from pathlib import Path
import json
import logging
import sys
from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def check(path, ref):
    p = PSDImage.open(path)
    index = p._record.layer_and_mask_information.tagged_blocks.get_data(b'artd')
    layers = list(p.descendants())
    art = [l for l in p if l.kind == 'artboard']
    assert len(layers) == ref['layers'], 'layer count'
    assert int(index[b'Cnt ']) == len(art) == len(ref['boards']), 'board count'
    for l, (lid, name, b, content) in zip(art, ref['boards']):
        assert l.layer_id == lid and l.name == name, 'identity'
        assert l.bbox == (b['x'], b['y'], b['x']+b['width'], b['y']+b['height']), 'bounds'
        assert [v.name for v in l.descendants()] == content, 'children'
        row = l.tagged_blocks.get_data(b'artb') or l.tagged_blocks.get_data(b'abdd')
        assert list(map(int, row.get(b'guideIndeces', []))) == b['guideIndices']
        if b.get('background'):
            kind = int(row[b'artboardBackgroundType'])
            if kind == 4:
                c = row[b'Clr ']
                if b'Rd  ' in c:
                    assert '#%02x%02x%02x' % tuple(round(float(c[k])) for k in (b'Rd  ', b'Grn ', b'Bl  ')) == b['background']
            else:
                assert ['white', 'black', 'transparent'][kind-1] == b['background']
    if '-solo' in path.name:
        assert len(p) == 1 and len(art) == 1 and art[0].bbox == (0, 0, p.width, p.height)
        assert [v.text.replace('\r', '\n') for v in layers if v.kind == 'type'] == [v.replace('\r', '\n') for v in ref['text']]
    elif '-create' in path.name:
        assert len(ref['boards'][-1][2]['guideIndices']) == 5


def main():
    if not __debug__:
        raise RuntimeError('requires Python assertions')
    root, source = map(Path, sys.argv[1:])
    for line in source.read_text().splitlines():
        s = json.loads(line)
        result = {'file': s['file'], 'verified': 0, 'layers': 0, 'solo': 0}
        try:
            if s.get('error'):
                raise ValueError(s['error'])
            if s.get('fixed'):
                result['fixed'] = True
            else:
                assert len(s['checks']) == 1 + s['existing'] + (s['existing'] > 0)
                for item in s['checks']:
                    name = item['filename']
                    assert name and Path(name).name == name
                    check(root / name, item)
                    result['verified'] += 1
                    result['layers'] += item['layers']
                    result['solo'] += int('-solo' in name)
                result['ok'] = True
        except Exception as e:
            result['error'] = repr(e)
        print(json.dumps(result))


if __name__ == '__main__':
    main()
