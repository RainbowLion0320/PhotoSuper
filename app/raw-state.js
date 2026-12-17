import { rawSettings } from '../core/raw-options.js'

const defaults = {
  linear: { line: [0.5, 0.25, 0.5, 0.65] },
  radial: { ellipse: [0.5, 0.5, 0.27, 0.33] },
  brush: { strokes: [] },
  luminance: { range: [0.2, 0.65] },
  color: { color: '#cd7c57' },
}
export function localDefaults(mask) {
  return { ...structuredClone(defaults[mask.type]), ...mask }
}
export function rawEntry(file, original, initial = {}) {
  const o = rawSettings({ ...original?.settings, ...initial })
  o.masks = o.masks.map(localDefaults)
  return {
    file,
    original,
    filename: original?.filename || file.name,
    bytes: original?.bytes,
    dcp: original?.dcp,
    dcpName: original?.dcp ? '内嵌 DCP' : undefined,
    o,
    log: [],
    cursor: -1,
    profileId: 0,
    selected: true,
  }
}
function snapshot(entry) {
  const { o, dcp, dcpName, profileId } = entry
  return { json: JSON.stringify(o), dcp, dcpName, profileId }
}
export function remember(entry, key, end = true) {
  const time = performance.now(),
    next = snapshot(entry),
    previous = entry.log[entry.cursor]
  if (previous && next.json === previous.json && next.dcp === previous.dcp) {
    if (end) previous.open = false
    return
  }
  entry.log.splice(entry.cursor + 1)
  const merge = previous && previous.open && previous.key === key && time - previous.time < 1200
  const index = merge ? entry.cursor : ++entry.cursor
  entry.log[index] = { ...next, key, time, open: !end }
  if (entry.log.length > 50) {
    entry.log.shift()
    entry.cursor--
  }
}
export function restore(entry, index) {
  const value = entry.log[index]
  if (!value) return
  const { json, dcp, dcpName, profileId } = value
  Object.assign(entry, { cursor: index, o: rawSettings(JSON.parse(json)), dcp, dcpName, profileId })
}
export function newMask(type) {
  return localDefaults({ type })
}
export function applyLook(o, params) {
  const base = rawSettings()
  const keep =
    'demosaic reconstruction removeCA gainMap fullSensor crop rotation flipX flipY distortion vertical horizontal angle scale masks depth profile resolution embedOriginal maxSize whiteBalance multipliers kelvin sharpening sharpenRadius sharpenDetail sharpenMask luminanceNoise colorNoise'.split(
      ' ',
    )
  return rawSettings({ ...base, ...Object.fromEntries(keep.map((k) => [k, o[k]])), ...params })
}
export function turnCamera(o, action) {
  const sign = action === 'right' ? 1 : action === 'left' ? -1 : 0
  const horizontal = action === 'flipX',
    vertical = action === 'flipY'
  const map = ([x, y]) =>
    sign === 1 ? [1 - y, x] : sign === -1 ? [y, 1 - x] : horizontal ? [1 - x, y] : [x, 1 - y]
  if (sign) {
    o.rotation = (o.rotation + sign * 90 + 360) % 360
    ;[o.flipX, o.flipY] = [o.flipY, o.flipX]
  } else if (horizontal || vertical) o[action] = !o[action]
  const [l, t, r, b] = o.crop,
    [x, y] = map([l, t]),
    [u, v] = map([r, b])
  o.crop = [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)]
  o.masks = o.masks.map((m) => {
    if (m.type === 'brush')
      return { ...m, strokes: m.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(map) })) }
    if (m.type === 'linear') return { ...m, line: [...map(m.line), ...map(m.line.slice(2))] }
    if (m.type === 'radial') {
      const [a, b, rx, ry] = m.ellipse
      return {
        ...m,
        ellipse: [...map([a, b]), ...(sign ? [ry, rx] : [rx, ry])],
        angle: (m.angle || 0) * (sign ? 1 : -1),
      }
    }
    return m
  })
}
export function applyPreset(entry, params) {
  const o = rawSettings({ ...entry.o, ...params, embedOriginal: entry.o.embedOriginal })
  o.masks = o.masks.map(localDefaults)
  entry.o = o
}
