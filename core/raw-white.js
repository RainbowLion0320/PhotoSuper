// DNG neutral ↔ CIE XYZ. Matrices are interpolated in reciprocal Kelvin.
// The daylight approximation joins the warm black-body locus continuously.
import { inverseMatrix } from './projective.js'
import { clamp01 } from './raw-mask.js'

const mix = (a, b, t) => a + (b - a) * t
const cubic = (x, a, b, c, d) => ((a * x + b) * x + c) * x + d
export function whitePoint(k) {
  const r = 1000 / k
  const x =
    k <= 4000
      ? cubic(r, -0.2661239, -0.2343589, 0.8776956, 0.17991)
      : cubic(r, -3.0258469, 2.1070379, 0.2226347, 0.24039)
  const y =
    k <= 2222
      ? cubic(x, -1.1063814, -1.3481102, 2.18555832, -0.20219683)
      : k <= 4000
        ? cubic(x, -0.9549476, -1.37418593, 2.09137015, -0.16748867)
        : cubic(x, 3.081758, -5.8733867, 3.75112997, -0.37001483)
  const d =
    k <= 7000 ? cubic(r, -4.607, 2.9678, 0.09911, 0.244063) : cubic(r, -2.0064, 1.9018, 0.24748, 0.23704)
  const f = clamp01((k - 4000) / 1100)
  return [mix(x, d, f), mix(y, -3 * d * d + 2.87 * d - 0.275, f)]
}
function uv([x, y]) {
  const n = -2 * x + 12 * y + 3
  return [(4 * x) / n, (6 * y) / n]
}
function nearest(point) {
  if (!point || !(point[0] > 0) || !(point[1] > 0)) return
  const [u, v] = uv(point)
  const distance = (r) => {
    const [a, b] = uv(whitePoint(1000 / r))
    return (u - a) ** 2 + (v - b) ** 2
  }
  let a = 0.02,
    b = 2 / 3
  for (let i = 0; i < 32; i++) {
    const l = a + (b - a) / 3,
      r = b - (b - a) / 3
    if (distance(l) > distance(r)) a = l
    else b = r
  }
  return 2000 / (a + b)
}
const dot = (m, [a, b, c]) => [0, 3, 6].map((i) => m[i] * a + m[i + 1] * b + m[i + 2] * c)
const valid = (m) => m?.rows === 3 && m.values?.length === 9 && m.values.every(Number.isFinite)
function interpolate(list, t) {
  const [a, b] = (list || []).filter(valid)
  if (!a) return
  if (!b) return a.values
  const f =
    a.temperature && b.temperature && a.temperature !== b.temperature
      ? clamp01((1 / t - 1 / a.temperature) / (1 / b.temperature - 1 / a.temperature))
      : 0.5
  return a.values.map((v, i) => mix(v, b.values[i], f))
}
function transform(m, k) {
  if (!m) return
  const toCamera = interpolate(m.color, k)
  if (!toCamera) return
  const calibration = interpolate(m.calibration, k)
  if (!calibration && !m.analogBalance?.length) return toCamera
  const combined = new Array(9)
  for (let col = 0; col < 3; col++) {
    const xyz = [toCamera[col], toCamera[3 + col], toCamera[6 + col]]
    const column = calibration ? dot(calibration, xyz) : xyz
    for (let row = 0; row < 3; row++) combined[row * 3 + col] = column[row] * (m.analogBalance?.[row] || 1)
  }
  return combined
}
export function cameraTemperature(m) {
  const measured = nearest(m.dng?.asShotWhiteXY)
  if (measured) return Math.round(measured / 10) * 10
  const neutral = m.dng?.asShotNeutral || m.whiteBalance?.map((q) => 1 / q)
  if (!neutral || neutral.length < 3 || !neutral.slice(0, 3).every((v) => Number.isFinite(v) && v > 0)) return
  let k = 5500
  for (let i = 0; i < 18; i++) {
    const matrix = transform(m.colorMatrices, k)
    if (!matrix) return
    let xyz
    try {
      xyz = dot(inverseMatrix(matrix), neutral)
    } catch {
      return
    }
    const amount = xyz[0] + xyz[1] + xyz[2]
    if (!(amount > 0)) return
    const next = nearest([xyz[0] / amount, xyz[1] / amount])
    if (!next) return
    if (Math.abs(next - k) < 0.5) break
    k = (k + next) / 2
  }
  return Math.round(k / 10) * 10
}
export function customWhite(m, k) {
  if (!k || m.whiteBalanceApplied || m.colorMatrices?.color?.[0]?.rows !== 3) return
  const matrix = transform(m.colorMatrices, k)
  if (!matrix) return
  const [x, y] = whitePoint(k)
  const [r, g, b] = dot(matrix, [x / y, 1, (1 - x - y) / y])
  const gains = [g / r, 1, g / b]
  if (gains.every((q) => q >= 0.05 && q <= 20)) return gains
}
