import { inverseMatrix } from './projective.js'
import { multiply3 } from './transform-plane.js'
import { check } from './surface.js'
export const scenePrimaries = {
  srgb: [0.64, 0.33, 0.3, 0.6, 0.15, 0.06, 0.3127, 0.329],
  p3: [0.68, 0.32, 0.265, 0.69, 0.15, 0.06, 0.3127, 0.329],
  rec2020: [0.708, 0.292, 0.17, 0.797, 0.131, 0.046, 0.3127, 0.329],
  acescg: [0.713, 0.293, 0.165, 0.83, 0.128, 0.044, 0.32168, 0.33767],
  aces2065: [0.7347, 0.2653, 0, 1, 0.0001, -0.077, 0.32168, 0.33767],
  xyz: [1, 0, 0, 1, 0, 0, 1 / 3, 1 / 3],
}
export const sceneSpaces = {
  srgb: '线性 sRGB / Rec. 709',
  p3: '线性 Display P3',
  rec2020: '线性 Rec. 2020',
  acescg: 'ACEScg · AP1',
  aces2065: 'ACES2065-1 · AP0',
  xyz: 'CIE XYZ',
}
export function multiplyRGB(m, r, g, b, out) {
  out[0] = r * m[0] + g * m[1] + b * m[2]
  out[1] = r * m[3] + g * m[4] + b * m[5]
  out[2] = r * m[6] + g * m[7] + b * m[8]
  return out
}
// Evaluate from unnormalized xy vectors. This also describes the special
// OpenEXR XYZ primaries, two of which have a zero y coordinate.
export function toXYZ(primaries = scenePrimaries.srgb) {
  const [rx, ry, gx, gy, bx, by, x, y] = primaries
  check(primaries.length === 8 && primaries.every(Number.isFinite) && y > 1e-9, '图像色度坐标无效')
  const base = [rx, gx, bx, ry, gy, by, 1 - rx - ry, 1 - gx - gy, 1 - bx - by]
  const factors = multiplyRGB(inverseMatrix(base), x / y, 1, (1 - x - y) / y, [])
  return base.map((v, i) => v * factors[i % 3])
}
export function sceneMatrix(from = scenePrimaries.srgb, to = scenePrimaries.srgb) {
  if (from.every((x, i) => Math.abs(x - to[i]) < 1e-7)) return null
  const m = multiply3(inverseMatrix(toXYZ(to)), toXYZ(from))
  check(m.every(Number.isFinite), '色度变换无效')
  return m
}
export function choosePrimaries(label = 'srgb') {
  check(Object.hasOwn(scenePrimaries, label), '未知线性 RGB 空间')
  return scenePrimaries[label]
}
