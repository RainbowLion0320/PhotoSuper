import { splineSecondDerivatives } from './adjustments.js'
import { clamp01 } from './blend.js'
import { check, number } from './surface.js'

const curves = {
  直线: [
    [0, 0],
    [255, 255],
  ],
  反向: [
    [0, 255],
    [255, 0],
  ],
  锥形: [
    [0, 0],
    [128, 255, false],
    [255, 0],
  ],
  倒锥形: [
    [0, 255],
    [128, 0, false],
    [255, 255],
  ],
  圆弧: [
    [0, 0],
    [41, 127],
    [120, 214],
    [200, 249],
    [255, 255],
  ],
  缓入: [
    [0, 0],
    [96, 18],
    [190, 86],
    [255, 255],
  ],
  缓入缓出: [
    [0, 0],
    [54, 10],
    [200, 245],
    [255, 255],
  ],
  环形: [
    [0, 0],
    [38, 18],
    [131, 255],
    [221, 16],
    [255, 0],
  ],
  双环: [
    [0, 0],
    [63, 255],
    [128, 0],
    [191, 255],
    [255, 0],
  ],
  波浪: [
    [0, 0],
    [55, 211],
    [121, 19],
    [189, 238],
    [255, 128],
  ],
  阶梯: [
    [0, 0],
    [64, 0, false],
    [65, 85, false],
    [128, 85, false],
    [129, 170, false],
    [192, 170, false],
    [193, 255, false],
    [255, 255],
  ],
  锯齿: [
    [0, 0],
    [64, 255, false],
    [128, 0, false],
    [192, 255, false],
    [255, 0],
  ],
}
export const contourPresets = Object.fromEntries(
  Object.entries(curves).map(([name, points]) => [
    name,
    { name, curve: points.map(([x, y, curved = true]) => ({ x, y, curved })) },
  ]),
)
export function validateContour(c) {
  check(
    Array.isArray(c?.curve) && c.curve.length >= 2 && c.curve.length <= 256,
    '等高线需要 2 至 256 个控制点',
  )
  const name = c.name ?? '自定'
  check(typeof name === 'string' && name.length <= 255 && !name.includes('\0'), '等高线名称无效')
  let prior = -1
  const curve = c.curve.map((p) => {
    const x = number(p?.x, 0, 255),
      y = number(p?.y, 0, 255)
    check(x > prior, '等高线的输入值需递增')
    prior = x
    check(p.curved == null || typeof p.curved === 'boolean', '控制点类型无效')
    return { x, y, curved: p.curved ?? true }
  })
  check(curve[0].x === 0 && curve.at(-1).x === 255, '等高线的两端输入必须是 0 和 255')
  return { name, curve }
}
// 'Cnty' denotes a smooth join. A corner terminates the spline on both
// sides, avoiding an overshoot on the next segment.
const tables = new WeakMap()
function nonlinear(points) {
  return points?.length >= 2 && points.length <= 4096 &&
    !(points.length === 2 && points.every((p) => p.x === p.y)) &&
    points.every((p, i) => Number.isFinite(p.x) && Number.isFinite(p.y) && (!i || p.x > points[i - 1].x))
}
function sampleCurve(points, data) {
  const second = new Float64Array(points.length)
  for (let i = 1, first = 0; i < points.length; i++)
    if (points[i].curved === false || i === points.length - 1) {
      second.set(splineSecondDerivatives(points.slice(first, i + 1).map((p) => [p.x, p.y])), first)
      first = i
    }
  const samples = data.length - 1
  let j = 1
  for (let i = 0; i <= samples; i++) {
    const x = samples === 255 ? i : (i / samples) * 255
    while (j < points.length - 1 && points[j].x < x) j++
    const p = points[j - 1],
      q = points[j],
      w = q.x - p.x,
      t = clamp01((x - p.x) / w),
      a = 1 - t
    const h = (((a * a * a - a) * second[j - 1] + (t * t * t - t) * second[j]) * w * w) / 6
    const value = Math.min(255, Math.max(0, p.y * a + q.y * t + h))
    data[i] = samples === 255 ? fixedKnot(value) : value / 255
  }
}

// Native Satin samples the spline at each integral input byte. Expand
// the fractional part about its midpoint, then interpolate in 8.8. A
// sharp turn such as (128,255) must retain its exact peak.
function fixedKnot(value) {
  const whole = Math.floor(value)
  const fraction = Math.round(((value - whole - 0.5) * 65536) / 255 + 128)
  return whole * 256 + Math.max(0, Math.min(256, fraction))
}
const fixedTables = new WeakMap()
export function contourKnots(contour) {
  const points = contour?.curve
  let data = fixedTables.get(points)
  if (!data && nonlinear(points)) {
    data = new Uint16Array(256)
    sampleCurve(points, data)
    fixedTables.set(points, data)
  }
  return data
}

export function contourFunction(contour, antialias = false) {
  const points = contour?.curve
  const cached = tables.get(points)
  if (cached) return antialias ? cached.smooth : cached.direct
  if (!nonlinear(points)) return clamp01
  const samples = 4096
  const data = new Float32Array(samples + 1)
  sampleCurve(points, data)
  const direct = (v) => {
    const k = clamp01(v) * samples,
      i = k | 0
    return i === samples ? data[i] : data[i] + (data[i + 1] - data[i]) * (k - i)
  }
  const smooth = (v) =>
    v <= 0 || v >= 1 ? direct(v) : (direct(v - 0.5 / 255) + 2 * direct(v) + direct(v + 0.5 / 255)) * 0.25
  tables.set(points, { direct, smooth })
  return antialias ? smooth : direct
}
