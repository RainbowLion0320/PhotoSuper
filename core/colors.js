import { clamp01 } from './blend.js'
export const wrap = (x) => x - Math.floor(x)
export const toLinear = (q) => (q <= 0.04045 ? q / 12.92 : ((q + 0.055) / 1.055) ** 2.4)
export const toSRGB = (q) => (q <= 0.0031308 ? 12.92 * q : 1.055 * q ** (1 / 2.4) - 0.055)
export function parseHex(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('颜色应为 #rrggbb')
  const n = parseInt(hex.slice(1), 16)
  return { r: n >>> 16, g: (n >>> 8) & 255, b: n & 255 }
}
export function hexColor(color) {
  return (
    '#' +
    rgb(color)
      .map((x) =>
        Math.round(255 * clamp01(x))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
export function hue(t) {
  return clamp01(Math.abs(wrap(t) * 6 - 3) - 1)
}
export function hueOf(r, g, b, min = Math.min(r, g, b), max = Math.max(r, g, b)) {
  const c = max - min
  if (c === 0) return 0
  return wrap((r === max ? (g - b) / c : g === max ? 2 + (b - r) / c : 4 + (r - g) / c) / 6)
}
export function hslToRgb(out, h, s, l) {
  const k = (1 - Math.abs(2 * l - 1)) * s,
    f = l - 0.5 * k
  out[0] = f + k * hue(h)
  out[1] = f + k * hue(h - 1 / 3)
  out[2] = f + k * hue(h + 1 / 3)
  return out
}
export function labToRgb(l, a, b) {
  return xyzD50ToLinear(labToXyzD50(l, a, b)).map((q) => clamp01(toSRGB(q)))
}
export function labToXyzD50(l, a, b) {
  const y = (l * 100 + 16) / 116
  const f = (t) => (t > 6 / 29 ? t ** 3 : ((t - 4 / 29) * 108) / 841)
  const X = 0.96422 * f(y + (a * 128) / 500),
    Y = f(y),
    Z = 0.82521 * f(y - (b * 128) / 200)
  return [X, Y, Z]
}
export function xyzD50ToLinear([X, Y, Z]) {
  return [
    3.133856 * X - 1.616867 * Y - 0.490615 * Z,
    -0.978769 * X + 1.916142 * Y + 0.033454 * Z,
    0.071945 * X - 0.228991 * Y + 1.405243 * Z,
  ]
}
export function rgb(c) {
  if (!c) return [0, 0, 0]
  if (typeof c === 'string') c = parseHex(c)
  if ('r' in c) return [c.r / 255, c.g / 255, c.b / 255]
  if ('fr' in c) return [c.fr, c.fg, c.fb].map(clamp01)
  if ('c' in c) return [c.c, c.m, c.y].map((v) => (1 - v / 255) * (1 - c.k / 255))
  // A gray action descriptor is a percentage of black ink.
  if ('k' in c) return [1 - c.k / 255, 1 - c.k / 255, 1 - c.k / 255]
  if ('h' in c) return [c.h, c.h - 1 / 3, c.h + 1 / 3].map((t) => c.b * (1 - c.s + c.s * hue(t)))
  if ('l' in c) return labToRgb(c.l, c.a, c.b)
  return [0, 0, 0]
}
export function toOKLab(rgb) {
  return linearToOKLab(rgb.map(toLinear))
}
export function linearToOKLab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}
export function fromOKLab(lab) {
  return oklabToLinear(lab).map((q) => clamp01(toSRGB(q)))
}
export function oklabToLinear([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}
export function linearToXyzD50([r, g, b]) {
  return [
    0.4360747 * r + 0.3850649 * g + 0.1430804 * b,
    0.2225045 * r + 0.7168786 * g + 0.0606169 * b,
    0.0139322 * r + 0.0971045 * g + 0.7141733 * b,
  ]
}

const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29)
// D50 sRGB -> Lab. Signed a/b components are biased half a sample range.
export function rgbToLab(r, g, b) {
  return xyzD50ToLab(linearToXyzD50([toLinear(r), toLinear(g), toLinear(b)]))
}
export function xyzD50ToLab([X, Y, Z]) {
  const x = f(X / 0.96422)
  const y = f(Y)
  const z = f(Z / 0.82521)
  return [clamp01((116 * y - 16) / 100), (500 * (x - y)) / 128, (200 * (y - z)) / 128]
}
