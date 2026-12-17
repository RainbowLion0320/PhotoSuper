import { cubicExtrema } from './paths.js'
import { check } from './surface.js'

const identity = [1, 0, 0, 1, 0, 0]
function apply(points, m) {
  const result = new Array(points.length)
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i],
      y = points[i + 1]
    result[i] = m[0] * x + m[2] * y + m[4]
    result[i + 1] = m[1] * x + m[3] * y + m[5]
  }
  return result
}
export function framePoints(path) {
  const p = path?.bezierCurve?.controlPoints
  if (path?.data?.type !== 2 || !p?.length || p.length % 8 || p.length > 65536) return
  return apply(p, path.data.frameMatrix || identity)
}
export function pagePathPoints(text) {
  const p = framePoints(text?.textPath)
  return p && apply(p, text.transform || identity)
}

function extent(points, k) {
  let low = Infinity,
    high = -Infinity
  for (let i = k; i < points.length; i += 8) {
    const a = points[i],
      b = points[i + 2],
      c = points[i + 4],
      d = points[i + 6]
    low = Math.min(low, a, d)
    high = Math.max(high, a, d)
    for (const t of cubicExtrema(a, b, c, d)) {
      if (!(t > 0 && t < 1)) continue
      const u = 1 - t
      const value = a * u * u * u + 3 * b * u * u * t + 3 * c * u * t * t + d * t * t * t
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  return [low, high]
}

// Photoshop anchors a text frame to the upper left of its actual Bézier
// bounds every time it regenerates the type. Split the translation between
// Txt2 and TySh so page coordinates AND the original knots stay invariant.
export function anchorPath(text) {
  const path = text.textPath
  if (path?.data?.type !== 2) return text
  const p = framePoints(path)
  check(p && p.every(Number.isFinite), '路径文字的曲线或变换记录不完整')
  const [x, r] = extent(p, 0),
    [y, b] = extent(p, 1)
  if (Math.abs(x) < 0.00005 && Math.abs(y) < 0.00005) return text
  const m = [...(path.data.frameMatrix || identity)]
  m[4] -= x
  m[5] -= y
  const t = [...text.transform]
  t[4] += t[0] * x + t[2] * y
  t[5] += t[1] * x + t[3] * y
  return {
    ...text,
    transform: t,
    boxBounds: [0, 0, r - x, b - y],
    textPath: { ...path, data: { ...path.data, frameMatrix: m } },
  }
}
