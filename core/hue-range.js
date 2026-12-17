import { check, number } from './surface.js'
import { wrap } from './colors.js'

export const hueNames = Object.freeze({
  reds: '红色',
  yellows: '黄色',
  greens: '绿色',
  cyans: '青色',
  blues: '蓝色',
  magentas: '洋红',
})
export const hueZones = Object.keys(hueNames)
export const rangeKeys = ['a', 'b', 'c', 'd']
export const hueLabels = ['左侧过渡', '左边界', '右边界', '右侧过渡']
export const turn = (deg) => ((deg % 360) + 360) % 360
export const angleDelta = (a, b) => turn(a - b + 180) - 180
export const limit = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
export function defaultRange(i) {
  return [315, 345, 15, 45].map((x) => turn(x + i * 60))
}
export function rangeSettings(zone, points) {
  check(hueZones.includes(zone), '需要六个颜色范围之一')
  hueSpan(points)
  return Object.fromEntries(rangeKeys.map((k, i) => [zone + '.' + k, points[i]]))
}
export function settingsRange(settings, zone) {
  const fallback = defaultRange(hueZones.indexOf(zone))
  return rangeKeys.map((k, i) => settings[zone + '.' + k] ?? fallback[i])
}
export function hueSpan(points) {
  check(Array.isArray(points) && points.length === 4, '色相范围需要四个角度')
  const span = []
  for (let i = 0; i < 4; i++) {
    const x = number(points[i], 0, 359, true)
    span.push(i ? span[i - 1] + turn(x - points[i - 1]) : x)
  }
  check(span[3] - span[0] < 360, '请按色相环的顺序设置四个角度，允许跨越 0°')
  return span
}
export function hueCenter(points) {
  const [, b, c] = hueSpan(points)
  return turn(Math.round((b + c) / 2))
}
export function shiftRange(points, delta) {
  return points.map((a) => turn(a + Math.round(delta)))
}
export function moveRangePoint(points, index, delta) {
  const s = hueSpan(points)
  if (index === 'all') return shiftRange(points, delta)
  if (index === 'core') {
    const dx = limit(Math.round(delta), s[0] - s[1], s[3] - s[2])
    return [points[0], turn(s[1] + dx), turn(s[2] + dx), points[3]]
  }
  number(index, 0, 3, true)
  const min = index === 0 ? s[3] - 359 : s[index - 1],
    max = index === 3 ? s[0] + 359 : s[index + 1]
  s[index] = limit(s[index] + Math.round(delta), min, max)
  return s.map(turn)
}
export function targetRange(points, deg, mode = 'pick') {
  const center = hueCenter(points)
  if (mode === 'pick') return shiftRange(points, Math.round(deg) - center)
  const [a, b, c, d] = hueSpan(points),
    middle = (b + c) / 2
  const x = Math.round(middle + angleDelta(deg, middle))
  const lo = b - a,
    hi = d - c
  if (mode === 'add') {
    if (x < b) return [Math.max(d - 359, x - lo), Math.max(d - 359, x), c, d].map(turn)
    if (x > c) return [a, b, Math.min(a + 359, x), Math.min(a + 359, x + hi)].map(turn)
  } else if (mode === 'subtract') {
    if (x < a || x > d) return points.slice()
    if (x < middle) return [x, Math.min(x + lo, c), c, d].map(turn)
    return [a, b, Math.max(x - hi, b), x].map(turn)
  } else throw Error('未知色相取样方式')
  return points.slice()
}
export function nearestRange(settings, hue, zones = hueZones) {
  const d = (zone) => Math.abs(angleDelta(hueCenter(settingsRange(settings, zone)), hue))
  return zones.reduce((a, b) => (d(a) <= d(b) ? a : b))
}
export function rangeWeight(h, c) {
  const deg = wrap(h - c.a / 360) * 360
  const left = wrap((c.b - c.a) / 360) * 360
  const right = wrap((c.c - c.a) / 360) * 360
  const end = wrap((c.d - c.a) / 360) * 360
  if (deg > end) return 0
  if (deg < left) return deg / (left || 1)
  if (deg > right) return (end - deg) / (end - right || 1)
  return 1
}
// Photoshop Lab hue travels around a square in the a/b plane. The
// measured RGB-family anchors are from PhotoCraft adjust/channels.rs (MIT).
const anchors = [0.1081, 0.271, 0.3725, 0.5366, 0.8263, 0.9226, 1.1081]
export function labRanges(h) {
  if (h < anchors[0]) h += 1
  let i = 0
  while (i < 5 && h > anchors[i + 1]) i++
  return (i + (h - anchors[i]) / (anchors[i + 1] - anchors[i])) / 6
}
export const labAngle = (x, y, r) =>
  wrap((x === r ? y / r : y === r ? 2 - x / r : x === -r ? 4 - y / r : 6 + x / r) / 8)
