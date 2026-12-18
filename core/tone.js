import { channelMixer } from './ink-mixer.js'
import { exposure } from './exposure.js'
import { processPhotoFilter } from './photo-process.js'
import { renderProfile } from './color-profile.js'
import { workingLevel16 } from './precision-word.js'
import { selective, colorizePlates } from './selective-color.js'
import { channelCurve, brightness, posterize } from './tone-curve.js'
import { vibrance, photoFilter } from './color-adjust.js'
import { balance, labBalance } from './color-balance.js'
import { clamp01, integerLum, lum } from './blend.js'
import { wrap } from './colors.js'
import { monochrome } from './monochrome.js'
import { hueAdjustment } from './hue-transfer.js'
import { gradientTable } from './fills.js'
import { embeddedLookup } from './lut.js'
import { processFromRGB } from './process-pixels.js'
import { hueZones as families, rangeWeight, labRanges, labAngle } from './hue-range.js'
const asByte = (x) => Math.round(clamp01(x) * 255)
const level = (x) => workingLevel16(clamp01(x))
// Map to the 4096-interval gradient before mixing in the black plate.
// Reducing the first three channels to a single byte loses narrow bands.
function rampLevel(r, g, b, depth) {
  if (depth === 16) return Math.round((4915 * level(r) + 9667 * level(g) + 1802 * level(b)) / 131072)
  if (depth === 8) return Math.round((4934 * asByte(r) + 9705 * asByte(g) + 1809 * asByte(b)) / 1024)
  return Math.round(lum(r, g, b) * 4096)
}
const normalized = (n) => Math.min(1, Math.max(-1, (n || 0) / 100))

const light = (x, t) => (t > 0 ? x + (1 - x) * t : x * (1 + t))
function saturationFactor(value) {
  if (value <= 0) return 1 - Math.floor(-value * 256 + 1e-6) / 256
  const n = Math.floor(254 * value + 1e-6)
  return Math.min(32767, Math.floor(65280 / Math.max(1, 255 - n))) / 256
}
function labHue(a, neutral) {
  const master = a.master || {}
  const angle = (master.hue || 0) / 360
  const scale = saturationFactor(normalized(master.saturation))
  const amount = normalized(master.lightness)
  const zones = families
    .map((k) => a[k])
    .filter((z) => z && (z.hue || z.saturation || z.lightness))
    .map((z) => ({ ...z, gain: saturationFactor(normalized(z.saturation)) - 1 }))
  return (out, L, x, y) => {
    x -= neutral
    y -= neutral
    const r = Math.max(Math.abs(x), Math.abs(y))
    out[0] = light(L, amount)
    out[1] = out[2] = neutral
    out[3] = 1
    if (r < 1e-7) return
    const h = labAngle(x, y, r)
    let shift = angle,
      gain = 1,
      value = 0
    if (zones.length) {
      const t = labRanges(h)
      for (const z of zones) {
        const w = rangeWeight(t, z)
        shift += (w * (z.hue || 0)) / 360
        gain += w * z.gain
        value += w * normalized(z.lightness)
      }
      out[0] = light(out[0], Math.max(-1, Math.min(1, value)))
    }
    const chroma = Math.max(0, Math.min(neutral, r * scale * gain))
    const u = 8 * wrap(h + shift + 1 / 8) - 1
    out[1] = clamp01(neutral + chroma * (u < 1 ? 1 : u < 3 ? 2 - u : u < 5 ? -1 : u - 6))
    out[2] = clamp01(neutral + chroma * (u < 1 ? u : u < 3 ? 1 : u < 5 ? 4 - u : -1))
  }
}
function compile(a, mode, depth, doc) {
  switch (a?.type) {
    case 'invert':
      return (p, r, g, b) => {
        p[0] = 1 - r
        p[1] = 1 - g
        p[2] = 1 - b
      }
    case 'curves':
    case 'levels':
      return channelCurve(a, mode, depth)
    case 'brightness/contrast':
      return brightness(a, mode, depth)
    case 'exposure':
      return exposure(a, doc)
    case 'hue/saturation':
      return hueAdjustment(a, depth)
    case 'posterize':
      return posterize(a, depth)
    case 'threshold': {
      const level = a.level ?? 128
      const q = depth === 16 ? 32768 : 255
      const cutoff = Math.round((q * level) / 255)
      return (p, r, g, b) => {
        const light = depth === 32 ? lum(r, g, b) * 255 : integerLum(clamp01(r), clamp01(g), clamp01(b), q)
        p[0] = p[1] = p[2] = +(light >= cutoff)
      }
    }
    case 'vibrance':
      return vibrance(a, depth, doc)
    case 'color balance':
      return balance(a, depth)
    case 'black & white':
      return monochrome(a, depth)
    case 'channel mixer':
      return channelMixer(a, depth)
    case 'selective color':
      return selective(a, depth)
    case 'photo filter':
      return photoFilter(a, depth, doc)
    case 'gradient map': {
      const lut = gradientTable(a, a.method, mode === 'Grayscale' && depth !== 32 ? doc : undefined)
      // Photoshop 27.4 maps integer data to the full ramp color even for
      // fully transparent stops. Keep those stops in grdm and in presets.
      // A fill or a noise ramp has its own, independent alpha semantics.
      const opaque = (depth === 8 || depth === 16) && a.gradientType !== 'noise'
      return (p, r, g, b, _k, jitter = 0) => {
        // A single 8-bit lightness channel addresses the 4096-step LUT
        // with a 4-bit shift. RGB and CMYK take a weighted path instead.
        const target = mode === 'Grayscale' && depth === 8 ? asByte(r) * 16 : rampLevel(r, g, b, depth)
        const n = Math.max(0, Math.min(4096, target + jitter))
        const i = 4 * (a.reverse ? 4096 - n : n),
          opacity = opaque ? 1 : lut[i + 3]
        p[0] = r + (lut[i] - r) * opacity
        p[1] = g + (lut[i + 1] - g) * opacity
        p[2] = b + (lut[i + 2] - b) * opacity
        return i > 0 && i < 16384 ? lut[i + 3] : 0
      }
    }
    case 'color lookup': {
      try {
        const t = embeddedLookup(a, doc, true)
        if (t.mode === 'CMYK')
          return Object.assign(
            (out, c, m, y, k) => {
              t.apply(out, 1 - c, 1 - m, 1 - y, 1 - k)
              for (let i = 0; i < 4; i++) out[i] = 1 - out[i]
            },
            { separated: true },
          )
        if (t.mode === 'Lab') {
          const neutral = depth === 16 ? 32768 / 65535 : 128 / 255,
            scale = (neutral * 255) / 128
          return Object.assign(
            (out, l, a, b) => {
              t.apply(out, l, a / scale, b / scale)
              out[1] *= scale
              out[2] *= scale
              out[3] = 1
            },
            { separated: true },
          )
        }
        return t.apply
      } catch {
        return null
      }
    }
    default:
      return null
  }
}
// CMYK channels use Photoshop file polarity. Curve inputs and level
// endpoints are expressed in the same 0..255 light scale as their values.
export function processTransform(a, doc, codec) {
  if (!a) return null
  if (a.type === 'photo filter') return processPhotoFilter(a, doc, codec)
  const max = doc.depth === 16 ? 32768 : 255
  if (a.type === 'gradient map') {
    const table = gradientTable(a, a.method, doc)
    const lab = doc.mode === 'Lab'
    return (out, r, g, b, k, jitter = 0) => {
      const target = lab
        ? doc.depth === 16
          ? level(r) / 8
          : asByte(r) * 16
        : rampLevel(r, g, b, doc.depth) * (doc.depth === 16 ? level(k) / 32768 : k)
      const index = Math.max(0, Math.min(4096, Math.round(target) + jitter))
      const n = 4 * (a.reverse ? 4096 - index : index)
      const t = a.gradientType === 'noise' ? table[n + 3] : 1
      // Preserve native K and Lab coordinates for same-space classic stops.
      if (table.inks) for (let i = 0; i < 4; i++) out[i] = table.inks[n + i]
      else codec.encode(table[n], table[n + 1], table[n + 2], out)
      out[0] = r + t * (1 - out[0] - r)
      out[1] = g + t * (1 - out[1] - g)
      out[2] = b + t * (1 - out[2] - b)
      out[3] = lab ? 1 : k + t * (1 - out[3] - k)
      return n > 0 && n < 16384 ? table[n + 3] : 0
    }
  }
  if (doc.mode === 'Lab') {
    if (a.type === 'color balance') return labBalance(a, doc.depth)
    const neutral = codec.neutral
    if (a.type === 'threshold') {
      const cutoff = Math.round(((a.level ?? 128) * max) / 255)
      return (out, L) => {
        out[0] = +(Math.round(clamp01(L) * max) >= cutoff)
        out[1] = out[2] = neutral
        out[3] = 1
      }
    }
    if (a.type === 'invert')
      return (out, L, x, y) => {
        const pivot = doc.depth === 8 ? 1 : 2 * neutral
        out[0] = 1 - L
        out[1] = pivot - x
        out[2] = pivot - y
        out[3] = 1
      }
    if (a.type === 'hue/saturation' && !a.colorize) return labHue(a, neutral)
    if (a.type === 'exposure') {
      const f = makeColorTransform(a, doc)
      return (out, L, x, y) => {
        f(out, L, L, L)
        out[1] = x
        out[2] = y
        out[3] = 1
      }
    }
  }
  if (['levels', 'curves', 'posterize', 'brightness/contrast'].includes(a.type))
    return makeColorTransform(a, doc)
  if (a.type === 'threshold') {
    const cutoff = Math.round(((a.level ?? 128) * max) / 255)
    return (out, r, g, b, k) => {
      out[0] = out[1] = out[2] = 1
      // Round the first three inverted plates before applying black.
      const light = integerLum(clamp01(r), clamp01(g), clamp01(b), max)
      out[3] = +(Math.round((light * Math.round(clamp01(k) * max)) / max) >= cutoff)
    }
  }
  if (doc.mode === 'CMYK' && a.type === 'channel mixer') return channelMixer(a, doc.depth, true)
  if (doc.mode === 'CMYK' && a.type === 'selective color') return selective(a, doc.depth, true)
  const transform = makeColorTransform(a, doc)
  if (!transform) return null
  if (transform.separated) return transform
  if (doc.mode === 'CMYK' && a.type === 'hue/saturation' && a.colorize)
    return colorizePlates(transform, doc.depth)
  if (doc.mode === 'CMYK' && (a.type === 'color balance' || (a.type === 'hue/saturation' && !a.colorize))) {
    return (out, c, m, y, k) => {
      transform(out, c, m, y)
      out[3] = k
    }
  }
  if (['invert', 'exposure'].includes(a.type)) {
    const p = [0, 0, 0]
    return (out, r, g, b, k) => {
      transform(out, r, g, b)
      transform(p, k, k, k)
      out[3] = p[0]
    }
  }
  return processFromRGB(codec, transform)
}
const cache = new WeakMap()
export function makeColorTransform(a, doc = {}) {
  if (!a) return null
  let m = cache.get(a)
  if (
    !m ||
    m.mode !== doc.mode ||
    m.depth !== doc.depth ||
    m.grayExposureGain !== doc.grayExposureGain ||
    m.profile !== renderProfile(doc) ||
    m.reader !== doc.versionInfo?.readerName ||
    m.issue !== doc.profileIssue
  ) {
    m = {
      mode: doc.mode,
      depth: doc.depth,
      grayExposureGain: doc.grayExposureGain,
      profile: renderProfile(doc),
      reader: doc.versionInfo?.readerName,
      issue: doc.profileIssue,
      fn: compile(a, doc.mode, doc.depth, doc),
    }
    cache.set(a, m)
  }
  return m.fn
}
