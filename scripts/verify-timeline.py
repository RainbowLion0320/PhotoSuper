"""Independently check PSD timeline, clip, track, key and audio records."""
import json
import logging
from pathlib import Path
import sys

from psd_tools import PSDImage

logging.disable(logging.CRITICAL)


def near(actual, expected):
    assert abs(float(actual) - expected) < 1e-6, (actual, expected)


def timestamp(row, key, expected):
    t = row[key]
    near(int(t[b'numerator']) / int(t[b'denominator']), expected)


def scope(row, clip):
    for key in ['start', 'duration', 'inTime', 'outTime']:
        timestamp(row[b'timeScope'], b'Strt' if key == 'start' else key.encode(), clip[key])


def keys(saved, track):
    assert len(saved) == len(track['keys']), 'key count'
    for row, ref in zip(saved, track['keys']):
        timestamp(row, b'time', ref['time'])
        assert row[b'animInterpStyle'].enum == (b'hold' if ref['interpolation'] == 'hold' else b'Lnr ')
        k = row[b'animKey']
        kind = ref['type']
        if kind == 'opacity':
            near(k[b'Opct'], ref['value'] * 100)
        elif kind == 'globalLighting':
            near(k[b'gblA'], ref['globalAngle'])
            near(k[b'globalAltitude'], ref['globalAltitude'])
        elif kind == 'position':
            near(k[b'Hrzn'], ref['x'])
            near(k[b'Vrtc'], ref['y'])
        elif kind == 'transform':
            near(k[b'rotation'], ref['rotation'])
            for raw, name in [(b'Scl ', 'scale'), (b'Skew', 'skew'), (b'translation', 'translation')]:
                near(k[raw][b'Hrzn'], ref[name]['x'])
                near(k[raw][b'Vrtc'], ref[name]['y'])
        else:
            assert kind == 'style' and b'sheetStyle' in k, kind


def tracks(saved, refs):
    assert len(saved) == len(refs)
    for t, ref in zip(saved, refs):
        assert t[b'trackID'].enum == (ref['type'] + 'Track').encode()
        assert bool(t[b'enab']) == ref['enabled']
        keys(t[b'keyList'], ref)
        if b'effectParams' in t and t[b'trackID'].enum == b'sheetTransformTrack':
            keys(t[b'effectParams'][b'keyList'], ref)


def check(path, s):
    p = PSDImage.open(path)
    d = p.image_resources.get_data(1075)
    t = s['timeline']
    assert d[b'enab']
    near(d[b'frameRate'], t['fps'])
    for key in ['time', 'duration', 'workInTime', 'workOutTime']:
        timestamp(d, key.encode(), t[key])
    tracks(d[b'globalTrackList'], t['globalTracks'])
    groups = d.get(b'audioClipGroupList', {}).get(b'audioClipGroupList', [])
    assert len(groups) == len(t.get('audio', []))
    for group, expect in zip(groups, t.get('audio', [])):
        clips = group[b'audioClipList']
        assert len(clips) == len(expect['clips'])
        assert group[b'groupID'].value.rstrip('\0') == expect['id']
        for c, ref in zip(clips, expect['clips']):
            scope(c, ref)
            assert bool(c[b'muted']) == ref['muted']
            near(c[b'audioLevel'], ref['level'])
            assert c[b'clipID'].value.rstrip('\0') == ref['id']
            assert c[b'frameReader'][b'Lnk '][b'Nm  '].value.rstrip('\0').endswith(ref['name'])
    if '-record.' in s['filename']:
        onion = p.image_resources.get_data(1078)
        assert int(onion[b'numBefore']) == 2 and int(onion[b'numAfter']) == 1
        assert int(onion[b'BlnM']) == 23 and int(onion[b'maxOpacity']) == 50
        assert t['audio'][0]['clips'][-1]['name'] == 'track.wav'
    records = p._record._get_layer_info().layer_records
    for i, layer_id, x, y, alpha, clip in s['layers']:
        r = records[i]
        assert (r.left, r.top, r.opacity) == (x, y, alpha)
        rows = r.tagged_blocks.get_data(b'shmd', [])
        clips = [m.data for m in rows if m.key == b'tmln']
        assert len(clips) == int(clip is not None)
        if not clip:
            continue
        row = clips[0]
        assert r.tagged_blocks.get_data(b'lyid') == int(row[b'LyrI']) == layer_id, 'layer ID'
        scope(row, clip)
        tracks(row.get(b'trackList', []), clip.get('tracks', []))


def main():
    if not __debug__:
        raise RuntimeError('requires Python assertions')
    root, source = map(Path, sys.argv[1:])
    for line in source.read_text().splitlines():
        s = json.loads(line)
        result = {'file': s['file'], 'verified': 0, 'layers': 0}
        try:
            if s.get('error'):
                raise ValueError(s['error'])
            if s.get('fixed') or s.get('frames'):
                result['fixed' if s.get('fixed') else 'frames'] = True
            else:
                assert len(s['checks']) == (3 if s['existing'] else 1)
                for item in s['checks']:
                    name = item['filename']
                    assert name and Path(name).name == name
                    check(root / name, item)
                    result['verified'] += 1
                    result['layers'] += len(item['layers'])
                result['ok'] = True
        except Exception as e:
            import traceback
            result['error'] = str(traceback.extract_tb(e.__traceback__)[-1].lineno) + ' ' + repr(e)
        print(json.dumps(result))


if __name__ == '__main__':
    main()
