"""Verify the title animation, audio link, picture frames and sound independently."""
from pathlib import Path
import math
import struct
import sys
import wave
work = Path("output/playwright")
if '--fixture' in sys.argv:
    work.mkdir(parents=True, exist_ok=True)
    with wave.open(str(work / 'tone.wav'), 'wb') as tone:
        tone.setparams((1, 2, 48000, 24000, 'NONE', ''))
        tone.writeframes(b''.join(struct.pack('<h', round(4096*math.sin(2*math.pi*523*i/48000)))
                                  for i in range(24000)))
    sys.exit()

import av
import numpy as np
from psd_tools import PSDImage

def time(t):
    return float(t[b'numerator']) / float(t[b'denominator'])

for name, position in [('motion.psd', .4), ('motion-reopen.psd', .8)]:
    psd = PSDImage.open(work / name)
    t = psd.image_resources.get_data(1075)
    assert time(t[b'time']) == position and float(t[b'frameRate']) == 20
    assert time(t[b'duration']) == 1
    c = t[b'audioClipGroupList'][b'audioClipGroupList'][0][b'audioClipList'][0]
    assert c[b'frameReader'][b'Lnk '][b'Nm  '].value.rstrip('\0') == 'tone.wav'
    assert time(c[b'timeScope'][b'Strt']) == .4 and time(c[b'timeScope'][b'duration']) == .5
    title = psd[-1]
    assert title.kind == 'type' and title.text == 'Dolomiti'
    clip = next(m.data for m in title._record.tagged_blocks.get_data(b'shmd') if m.key == b'tmln')
    assert time(clip[b'timeScope'][b'outTime']) == (1 if position == .4 else .75)
    x, opacity = [row[b'keyList'] for row in clip[b'trackList']]
    assert [int(row[b'animKey'][b'Hrzn']) for row in x] == ([-20, 20] if position == .4 else [-40, 0])
    assert [float(row[b'animKey'][b'Opct']) for row in opacity] == [100, 82.5, 40]
    assert opacity[1][b'animInterpStyle'].enum == b'hold'

for suffix in ['mp4', 'webm']:
    with av.open(str(work / ('motion.' + suffix))) as file:
        video = list(file.decode(video=0))
        assert len(video) == 20 and video[0].width == 320
        for i, frame in enumerate(video):
            assert abs(frame.time - i / 20) < .001
        assert abs(file.duration / av.time_base - 1) < .001
    with av.open(str(work / ('motion.' + suffix))) as file:
        audio = np.concatenate([f.to_ndarray()[0] for f in file.decode(audio=0)])
        assert len(audio) == 48000, len(audio)
        bounds = np.where(np.abs(audio) > .04)[0][[0, -1]] / 48000
        assert np.max(np.abs(bounds - [.4, .9])) < .002, bounds

print('Verified native keys, linked audio, clip trim and 20 video frames with 48,000 audio samples in both formats')
