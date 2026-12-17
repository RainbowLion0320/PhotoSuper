import { clamp01 } from './blend.js'
import { rgb, toLinear, toSRGB, linearToXyzD50, xyzD50ToLinear, labToRgb } from './colors.js'
import { workingRGB } from './working-rgb.js'
import { profileOf } from './color-profile.js'
import { workingLevel16 } from './precision-word.js'

const max = 32768
const signed = (v) => v * (v < 0 ? 128 : 127)
const white = [0.96422, 1, 0.82521]
// XYZ words of native v3 records. Never clip a Lab dye to the RGB gamut.
export function filterXYZ(c) {
  if (c?.l != null) {
    const y = (c.l * 100 + 16) / 116
    const f = (t) => Math.max(0, t >= 6 / 29 ? t ** 3 : (108 / 841) * (t - 4 / 29))
    return [f(y + signed(c.a) / 500), f(y), f(y - signed(c.b) / 200)]
  }
  return linearToXyzD50(rgb(c).map(toLinear)).map((v, i) => v / white[i])
}

// Photoshop's integer Lab conversion uses a lightness table at intervals
// of eight working levels, also above white. The dark segment has the
// rounded legacy slope. The two axis offsets truncate towards zero.
function node(k) {
  const v = k / max
  return Math.min(65535, Math.round(max * (v < 0.08 ? v / 9.024 : ((100 * v + 16) / 116) ** 3)))
}
function coordinate(level) {
  if (level <= 0) return 0
  const f = level % 8,
    base = level - f
  return Math.round(((8 - f) * node(base) + f * node(base + 8)) / 8)
}
export function filterLab(c) {
  const l = Math.round(c.l * max)
  const a = Math.round(signed(c.a) * 128),
    b = Math.round(signed(c.b) * 128)
  return [coordinate(l + Math.trunc(a * 0.59392)), coordinate(l), coordinate(l - Math.trunc(b * 1.4848))]
}
// Older phfl v2 dyes may use RGB words in the document's primaries.
// HDR stores those words linearly, while the dye itself still uses D50.
function rgbDye(c, doc) {
  const profile = doc?.mode === 'RGB' && doc.profile ? doc.profile : profileOf('srgb')
  const space = workingRGB(profile) ?? workingRGB(profileOf('srgb'))
  const color = rgb(c).map((value, i) => {
    const v = workingLevel16(clamp01(value))
    if (doc?.depth === 32) return v / max
    return profile.id === 'srgb' ? toLinear(v / max) : space.curves[i].input[v]
  })
  return space.basis.map((row) => Math.max(0, row[0] * color[0] + row[1] * color[1] + row[2] * color[2]))
}
export function filterSwatch(c, doc) {
  if (!c) return c
  let color
  if (c.l != null) color = labToRgb(c.l, signed(c.a) / 128, signed(c.b) / 128)
  else if (c.r != null && doc?.mode === 'RGB') {
    const xyz = rgbDye(c, doc).map((v, i) => v * white[i])
    color = xyzD50ToLinear(xyz).map((v) => clamp01(toSRGB(v)))
  } else return c
  return { r: color[0] * 255, g: color[1] * 255, b: color[2] * 255 }
}
export function filterFactors(a, doc) {
  const density = Math.round(clamp01(a.density ?? 0.25) * max)
  const words = a.color?.l != null ? filterLab(a.color) : rgbDye(a.color, doc).map((x) => Math.round(max * x))
  // Mix with white in 15-bit arithmetic. Exact half codes round down.
  return words.map((v) => (max + Math.floor((density * (v - max) + 16383) / max)) / max)
}
