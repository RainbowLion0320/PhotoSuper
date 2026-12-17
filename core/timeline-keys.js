// Timeline key values use native position offsets and absolute Smart Object
// transforms. Times remain rational when the source uses a fractional FPS.
import { check, number } from './surface.js'
import { stateOrigin } from './layer-comps.js'
import { mixStyle } from './frames.js'
import { editStyle } from './style-edit.js'
import { project } from './projective.js'
import { scaleEffects } from './geometry-paths.js'
export const keyTracks = {
  opacity: 'opacity',
  position: 'sheetPosition',
  style: 'style',
  transform: 'sheetTransform',
  globalLighting: 'globalLighting',
}
export const interpolationNames = ['linear', 'hold']
export const seconds = (f) => (f?.denominator ? f.numerator / f.denominator : 0)
export const changed = (row, fields, values) => ({
  ...row,
  ...values,
  _edits: [...new Set([...(row?._edits || []), ...fields])],
})
export const withOrigins = (a) => a?.map((v, _origin) => ({ ...v, _origin }))
export const loadTracks = (tracks) =>
  withOrigins(tracks)?.map((track) => ({
    ...track,
    keys: withOrigins(track.keys),
    effectParams: track.effectParams && { ...track.effectParams, keys: withOrigins(track.effectParams.keys) },
  }))
export function frameInterval(rate) {
  number(rate, 1, 240)
  const fractional = [24, 30, 48, 60, 120].find((n) => Math.abs(rate - (n * 1000) / 1001) < 0.001)
  if (fractional) return { numerator: 1001, denominator: fractional * 1000 }
  if (Number.isInteger(600 / rate)) return { numerator: 600 / rate, denominator: 600 }
  if (Number.isInteger(rate)) return { numerator: 100, denominator: 100 * rate }
  return { numerator: 10000, denominator: Math.round(rate * 10000) }
}
export function timeValue(t, seconds, negative = false) {
  number(seconds, negative ? -86400 : 0, 86400)
  const base = t.frameStep?.denominator ?? 600
  const denom =
    base > 0 && base <= 2147483647 && Math.abs(seconds * base) <= 2147483647
      ? base
      : Math.min(24000, Math.max(1, Math.floor(2147483646 / Math.max(1, Math.abs(seconds)))))
  const numerator = Math.round(seconds * denom)
  check(Number.isInteger(numerator) && Math.abs(numerator) <= 2147483647, '时间刻度超出文件范围')
  return { numerator, denominator: denom }
}
export function keyAt(track, time) {
  if (!track || track.enabled === false || !track.keys?.length) return
  const keys = track.keys
  let hi = 0
  while (hi < keys.length && seconds(keys[hi].time) <= time + 1e-8) hi++
  if (hi === 0) return keys[0]
  const left = keys[hi - 1],
    right = keys[hi]
  if (!right || left.interpolation === 'hold' || Math.abs(time - seconds(left.time)) < 1e-7) return left
  const t = (time - seconds(left.time)) / (seconds(right.time) - seconds(left.time))
  if (!Number.isFinite(t)) return left
  const mix = (a, b) => a + (b - a) * t
  const pair = (a, b) => ({ x: mix(a.x, b.x), y: mix(a.y, b.y) })
  switch (left.type) {
    case 'opacity':
      return { type: left.type, value: mix(left.value, right.value) }
    case 'position':
      return { type: left.type, x: Math.round(mix(left.x, right.x)), y: Math.round(mix(left.y, right.y)) }
    case 'transform':
      return {
        type: left.type,
        scale: pair(left.scale, right.scale),
        skew: pair(left.skew, right.skew),
        translation: pair(left.translation, right.translation),
        rotation: mix(left.rotation, right.rotation),
      }
    case 'style':
      return { type: left.type, style: mixStyle(left.style, right.style, t) }
    case 'globalLighting':
      return {
        type: left.type,
        globalAngle: Math.round(mix(left.globalAngle, right.globalAngle)),
        globalAltitude: Math.round(mix(left.globalAltitude, right.globalAltitude)),
      }
  }
}
export function currentTransform(l) {
  const p = l.placedLayer,
    q = p?.nonAffineTransform || p?.transform
  check(q?.length === 8 && p.width && p.height, '变换轨道需要带有尺寸的智能对象')
  const [x1, y1, x2, y2, x3, y3, x4, y4] = q
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const ux = Math.cos(angle),
    uy = Math.sin(angle)
  const sy = ((y4 - y1) * ux - (x4 - x1) * uy) / p.height
  const skewX = Math.atan2((x4 - x1) * ux + (y4 - y1) * uy, Math.abs(sy) * p.height)
  return {
    scale: { x: Math.hypot(x2 - x1, y2 - y1) / p.width, y: sy },
    rotation: (angle * 180) / Math.PI,
    skew: { x: (skewX * 180) / Math.PI, y: 0 },
    translation: { x: (x1 + x2 + x3 + x4) / 4, y: (y1 + y2 + y3 + y4) / 4 },
  }
}
export function transformQuad(p, key) {
  const a = (key.rotation * Math.PI) / 180,
    u = Math.cos(a),
    v = Math.sin(a)
  const tx = Math.tan((key.skew.x * Math.PI) / 180),
    ty = Math.tan((key.skew.y * Math.PI) / 180)
  const project = (x, y) => {
    const w = (x * key.scale.x * p.width) / 2,
      h = (y * key.scale.y * p.height) / 2
    const dx = w + (tx * Math.abs(key.scale.y) * y * p.height) / 2,
      dy = h + ty * w
    return [key.translation.x + dx * u - dy * v, key.translation.y + dx * v + dy * u]
  }
  return [...project(-1, -1), ...project(1, -1), ...project(1, 1), ...project(-1, 1)]
}
export function readKey(d, l, o) {
  const { kind } = o
  check(Object.hasOwn(keyTracks, kind), '未知关键帧类型')
  const key = { type: kind }
  switch (kind) {
    case 'opacity':
      key.value = number(o.value ?? l.opacity ?? 1, 0, 1)
      break
    case 'position': {
      const [x, y] = stateOrigin(l)
      key.x = o.x == null ? 0 : Math.round(number(o.x) - x)
      key.y = o.y == null ? 0 : Math.round(number(o.y) - y)
      break
    }
    case 'style':
      key.style = o.clearStyle ? undefined : o.effect ? editStyle(d, l, o.effect) : l.effects
      break
    case 'globalLighting':
      key.globalAngle = number(o.angle ?? d.globalAngle ?? 120, -360, 360, true)
      key.globalAltitude = number(o.altitude ?? d.globalAltitude ?? 30, 0, 90, true)
      break
    case 'transform': {
      const p = currentTransform(l)
      key.translation = { x: number(o.x ?? p.translation.x), y: number(o.y ?? p.translation.y) }
      key.scale = {
        x: number(o.scaleX ?? p.scale.x, -1000, 1000),
        y: number(o.scaleY ?? p.scale.y, -1000, 1000),
      }
      check(Math.abs(key.scale.x * key.scale.y) > 0.0000001, '变换比例不能为 0')
      key.rotation = number(o.rotation ?? p.rotation, -36000, 36000)
      key.skew = {
        x: number(o.skewX ?? p.skew.x, -89.999, 89.999),
        y: number(o.skewY ?? p.skew.y, -89.999, 89.999),
      }
      break
    }
  }
  return key
}
function replaceKeys(track, keys) {
  const updated = changed(track, ['keyList'], { keys })
  if (track.effectParams?.keys && track.type === 'sheetTransform') {
    // Parametric zoom/pan tracks store the same transform samples twice.
    // A key can have a different raw index in the independent second list.
    const origins = new Map(
      track.keys.filter((k) => k._origin != null).map((k) => [k._origin, seconds(k.time)]),
    )
    const paired = new Map(track.effectParams.keys.map((k) => [seconds(k.time), k._origin]))
    const effectKeys = keys.map((k) => ({ ...k, _origin: paired.get(origins.get(k._origin)) }))
    return changed(updated, ['effectParams'], { effectParams: { ...track.effectParams, keys: effectKeys } })
  }
  return updated
}
export function editKeys(track, t, o, key) {
  const { action } = o
  const next = track || { type: keyTracks[o.kind], enabled: true, keys: [] }
  if (action === 'track') {
    if (o.remove) return undefined
    check(typeof o.enabled === 'boolean', '请指定轨道开关')
    return changed(next, ['enab'], { enabled: o.enabled })
  }
  if (o.interpolation != null) check(interpolationNames.includes(o.interpolation), '插值应为线性或保持')
  const keys = [...next.keys]
  const i = keys.findIndex((k) => Math.abs(seconds(k.time) - seconds(t)) < 1e-7)
  if (action === 'key') {
    const old = keys[i]
    const entry = changed(old, ['animKey', 'animInterpStyle', 'time'], {
      ...key,
      time: t,
      interpolation: o.interpolation ?? old?.interpolation ?? 'linear',
      selected: old?.selected ?? false,
    })
    if (i >= 0) keys[i] = entry
    else keys.push(entry)
  } else {
    check(i >= 0, '当前位置没有该属性的关键帧')
    if (action === 'removeKey') keys.splice(i, 1)
    else {
      const row = keys[i],
        fields = [],
        update = {}
      if (o.interpolation) {
        fields.push('animInterpStyle')
        update.interpolation = o.interpolation
      }
      if (o.newTime) {
        check(
          !keys.some((k, j) => j !== i && Math.abs(seconds(k.time) - seconds(o.newTime)) < 1e-7),
          '目标时刻已有关键帧',
        )
        fields.push('time')
        update.time = o.newTime
      }
      check(fields.length, '请选择插值方式或新的时间')
      keys[i] = changed(row, fields, update)
    }
  }
  keys.sort((a, b) => seconds(a.time) - seconds(b.time))
  check(keys.length <= 16000, '此轨道关键帧过多')
  if (!keys.length) return undefined
  return replaceKeys(action === 'key' ? changed(next, ['enab'], { enabled: true }) : next, keys)
}
export function shiftKeys(tracks, dx, dy) {
  if (!tracks?.length || (!dx && !dy)) return tracks
  return tracks.map((t) =>
    t.type === 'sheetPosition'
      ? replaceKeys(
          t,
          t.keys.map((k) => changed(k, ['animKey'], { x: k.x - dx, y: k.y - dy })),
        )
      : t,
  )
}
export function projectTracks(l, m, scale, mark) {
  if (!l.timeline?.tracks?.length) return
  const tracks = l.timeline.tracks.map((t) => {
    if (t.type === 'sheetPosition') {
      const [x, y] = stateOrigin(l),
        [a, b] = project(m, x, y)
      return replaceKeys(
        t,
        t.keys.map((k) => {
          const [u, v] = project(m, x + k.x, y + k.y)
          return changed(k, ['animKey'], { x: Math.round(u - a), y: Math.round(v - b) })
        }),
      )
    }
    if (t.type === 'sheetTransform' && l.placedLayer) {
      return replaceKeys(
        t,
        t.keys.map((k) => {
          const q = transformQuad(l.placedLayer, k)
          const points = [0, 2, 4, 6].flatMap((i) => project(m, q[i], q[i + 1]))
          const updated = currentTransform({ placedLayer: { ...l.placedLayer, nonAffineTransform: points } })
          return changed(k, ['animKey'], updated)
        }),
      )
    }
    if (t.type === 'style' && Math.abs(scale - 1) > 1e-7)
      return replaceKeys(
        t,
        t.keys.map((k) => (k.style ? changed(k, ['animKey'], { style: scaleEffects(k.style, scale) }) : k)),
      )
    return t
  })
  if (tracks.some((v, i) => v !== l.timeline.tracks[i])) {
    l.timeline = changed(l.timeline, ['trackList'], { tracks })
    mark(l, 'timelineData')
  }
}
