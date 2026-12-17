import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import '../cli/engine.js'
import {
  createDocument,
  saveDocument,
  openDocument,
  applyOperation as edit,
  locate,
  renderDocument,
  snapshot,
  inspectDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { seconds, frameInterval, timeValue, currentTransform } from '../core/timeline-keys.js'
import { describeTimeline, describeClip, renderMoment, videoRange } from '../core/timeline.js'
import { animate, renderFrame, frameSheet } from '../core/animation-io.js'
import { moviePlan, soundtrack, audioClips } from '../core/movie.js'
import { exportGroup } from '../core/bulk-export.js'
import { gifFrames } from '../core/gif-codec.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { metadataEntries } from '../core/layer-metadata.js'
const time = (d, action, scope = {}) => edit(d, { op: 'timeline', action, ...scope })
const key = (d, kind, at, data = {}, id = 2) => time(d, 'key', { kind, time: at, id, ...data })
const seek = (d, v) => time(d, 'seek', { time: v })
const layer = (d, id = 2) => locate(d, id).l
const reopen = (d) => verifySaved(d, saveDocument(d))
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + ' differs from ' + b)
const alpha = (c, x = 5, y = 5) => c.getContext('2d').getImageData(x, y, 1, 1).data[3]
function source(psb = false) {
  const d = createDocument(80, 40, null, { psb, depth: psb ? 16 : 8 })
  edit(d, { op: 'rect', x: 2, y: 4, width: 12, height: 12, color: '#00aaff' })
  time(d, 'create', { fps: 24, duration: 2 })
  return d
}
test('PSD and high-depth PSB preserve sub-percent keys, relative offsets and native playback time', () => {
  for (const psb of [true, false]) {
    let d = source(psb)
    key(d, 'position', 0)
    key(d, 'position', 1, { x: 60, y: 8 })
    key(d, 'opacity', 0)
    key(d, 'opacity', 1, { value: 0.345 })
    d = reopen(d)
    const b = saveDocument(d)
    assert.equal(saveDocument(openDocument(b)), b)
    const scan = scanPSD(b)
    assert.ok(resources(b, scan).some((r) => r.id === 1075))
    assert.equal(
      metadataEntries(
        b,
        scan.records[1].blocks.find((e) => e.key === 'shmd'),
      ).filter((e) => e.key === 'tmln').length,
      1,
    )
    const prior = snapshot(d)
    const mid = renderMoment(d, 0.5)
    close(alpha(mid, 34, 7), 171, 2)
    assert.equal(alpha(mid), 0)
    assert.deepEqual(describeClip(layer(d)), describeClip(layer(prior)))
    for (const at of [1, 0, 0.5, 1, 0.5, 0]) {
      seek(d, at)
      d = reopen(d)
      const l = layer(d)
      assert.equal(l.left, 2 + 58 * at)
      assert.equal(l.top, 4 + 4 * at)
      close(l.opacity, 1 - at * 0.655, 0.004)
      assert.equal(l.timeline.tracks[1].keys[1].value, 0.345)
      assert.deepEqual(
        l.timeline.tracks[0].keys.map((k) => l.left + k.x),
        [2, 60],
      )
      assert.equal(describeTimeline(d).time, at)
    }
    assert.equal(inspectDocument(d).timeline.fps, 24)
    time(d, 'editKey', { id: 2, kind: 'position', time: 0, interpolation: 'hold' })
    time(d, 'editKey', { id: 2, kind: 'position', time: 1, to: 0.75 })
    seek(d, 0.5)
    assert.equal(layer(d).left, 2)
    seek(d, 0.75)
    assert.equal(layer(d).left, 60)
    time(d, 'removeKey', { id: 2, kind: 'position', time: 0.75 })
    assert.equal(layer(reopen(d)).left, 2)
  }
})
test('manual key capture, transform propagation, disabled tracks and clip visibility round-trip', () => {
  let d = source()
  key(d, 'position', 0)
  key(d, 'opacity', 0)
  seek(d, 1)
  edit(d, { op: 'move', id: 2, x: 32, y: 8 })
  edit(d, { op: 'set', id: 2, opacity: 0.2 })
  const prev = snapshot(d)
  seek(d, 0.5)
  assert.equal(layer(d).left, 17)
  close(layer(d).opacity, 0.6)
  assert.equal(layer(prev).left, 32)
  edit(d, { op: 'imageSize', width: 160, height: 80 })
  seek(d, 1)
  assert.equal(layer(reopen(d)).left, 64)
  time(d, 'track', { id: 2, kind: 'position', enabled: false })
  seek(d, 0)
  assert.equal(layer(d).left, 64)
  time(d, 'track', { id: 2, kind: 'position', enabled: true })
  assert.equal(layer(d).left, 4)
  time(d, 'clip', { id: 2, start: 0.2, inTime: 0.1, outTime: 0.7 })
  d = reopen(d)
  assert.ok(layer(d).outsideClip)
  assert.equal(alpha(renderDocument(d), 8, 9), 0)
  seek(d, 0.3)
  assert.ok(alpha(renderDocument(d), 14, 10) > 200)
  seek(d, 0.9)
  assert.equal(layer(reopen(d)).outsideClip, true)
  time(d, 'clear')
  const result = reopen(d)
  assert.equal(result.videoMode, false)
  assert.equal(layer(result).timeline, undefined)
  assert.equal(result.timeline, undefined)
})
test('transforms and styles interpolate and global light is persisted', () => {
  let d = source()
  const id = edit(d, { op: 'convertSmart', id: 2 })
  key(d, 'transform', 0, {}, id)
  key(d, 'transform', 1, { x: 48, rotation: 90 }, id)
  key(d, 'style', 0, { effect: { kind: 'dropShadow', size: 4 } }, id)
  key(d, 'style', 1, { effect: { kind: 'dropShadow', size: 8 } }, id)
  key(d, 'globalLighting', 0, { angle: 15, altitude: 10 })
  key(d, 'globalLighting', 1, { angle: 65, altitude: 60 })
  d = reopen(d)
  seek(d, 0.5)
  d = reopen(d)
  const l = layer(d, id)
  close(currentTransform(l).rotation, 45)
  close(l.effects.dropShadow[0].size.value, 6)
  assert.equal(d.globalAngle, 40)
  assert.equal(d.globalAltitude, 35)
  const altered = snapshot(d)
  time(altered, 'editKey', { id, kind: 'transform', time: 1, to: 1.2 })
  assert.ok(structureDifferences(d, altered).issues.some((e) => e.field === 'clip'))
})
test('work area, audio references, volume, trim, mute and onion settings are non-destructive', () => {
  let d = source()
  time(d, 'settings', { workIn: 0.25, workOut: 1.25, fps: 30 })
  time(d, 'onion', { enabled: true, before: 2, after: 3, mode: 'multiply' })
  time(d, 'addAudio', {
    linkPath: 'music/intro.wav',
    duration: 1.5,
    start: 0.25,
    inTime: 0.125,
    outTime: 1.25,
    level: 0.75,
  })
  d = reopen(d)
  assert.equal(d.onion.framesAfter, 3)
  const r = videoRange(d),
    c = audioClips(d, r)[0]
  assert.equal(r.count, 30)
  assert.equal(c.name, 'intro.wav')
  close(c.duration, 0.875)
  close(c.delay, 0.125)
  close(c.offset, 0.125)
  assert.equal(soundtrack(d, r, 'intro.wav')[0].level, 0.75)
  assert.equal(soundtrack(d, r, 'other.wav')[0].offset, 0.25)
  time(d, 'audio', { muteGroup: true })
  assert.equal(audioClips(reopen(d), r).length, 0)
  time(d, 'removeAudio')
  assert.equal(describeTimeline(reopen(d)).audio[0].clips.length, 0)
  time(d, 'clear')
  assert.equal(reopen(d).onion, undefined)
})
test('work area exports and proof sheets do not modify the original', async () => {
  const d = source()
  key(d, 'position', 0)
  key(d, 'position', 1, { x: 62 })
  time(d, 'settings', { workIn: 0, workOut: 0.5 })
  const gif = await animate(d, { format: 'gif' })
  const frames = gifFrames(gif.bytes).frames
  assert.equal(frames.length, 12)
  close(
    frames.reduce((a, b) => a + b.delay, 0),
    0.5,
  )
  assert.equal(alpha(frames.at(-1).canvas), 0)
  const png = await animate(d, { format: 'apng', from: 0, to: 1, fps: 30 })
  assert.equal(png.duration, 1)
  assert.equal(alpha(renderFrame(d, 24), 66, 7), 255)
  assert.ok(frameSheet(d).width > 80)
  const movie = moviePlan(d, { maxSize: 51 })
  assert.equal(movie.width, 50)
  assert.equal(movie.height, 26)
  const data = await exportGroup(d, { group: 'frames', format: 'psd' })
  const files = Object.values(unzipSync(data.bytes))
  assert.equal(files.length, 12)
  close(seconds(openDocument(files.at(-1)).timeline.time), 11 / 24)
  assert.equal(layer(d).left, 2)
  assert.equal(describeTimeline(d).time, 0)
})
test('fractional clocks are stable and invalid edits fail without changing documents', () => {
  const rate = 30000 / 1001
  const t = { frameStep: frameInterval(rate) }
  assert.deepEqual(timeValue(t, 3 / rate), { numerator: 3003, denominator: 30000 })
  const d = source()
  key(d, 'position', 0)
  key(d, 'position', 1, { x: 42 })
  const original = snapshot(d)
  for (const [action, p] of [
    ['editKey', { kind: 'position', id: 2, time: 0, to: 1 }],
    ['key', { kind: 'opacity', id: 2, value: 1.3 }],
    ['settings', { workIn: 2, workOut: 1 }],
    ['clip', { id: 2, start: 1, inTime: 1, outTime: 0.5 }],
    ['addAudio', { duration: 1, linkPath: '../private.wav' }],
    ['addAudio', { duration: 1, linkPath: 'https://example.org/sound.mp3' }],
    ['seek', { frame: 1, time: 1 }],
    ['seek', { time: -1 }],
  ]) {
    assert.throws(() => time(d, action, p))
    assert.deepEqual(structureDifferences(d, original).issues, [])
  }
  assert.throws(() => edit(d, { op: 'frame', action: 'create' }))
})
test('clearing and creating a new timeline in the same session cannot resurrect old audio or tracks', () => {
  let d = source()
  key(d, 'opacity', 0.5, { value: 0.5 })
  time(d, 'addAudio', { linkPath: 'song.wav', duration: 1 })
  d = reopen(d)
  time(d, 'clear')
  time(d, 'create', { duration: 3, fps: 30 })
  const after = reopen(d)
  assert.equal(describeTimeline(after).duration, 3)
  assert.equal(after.timeline.audioClipGroups, undefined)
  assert.equal(layer(after).timeline.tracks.length, 0)
  close(seconds(layer(after).timeline.outTime), 3)
})
