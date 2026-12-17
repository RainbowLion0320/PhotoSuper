import { clamp01, lum, noise } from './blend.js'
import { hueOf, hslToRgb, hue, toLinear, toSRGB, wrap } from './colors.js'
import { makeColorTransform } from './tone.js'
import { smooth, sharpen, bilateral } from './filter-neighborhood.js'
import { valueNoise } from './filter-art.js'

const names = ['composite', 'red', 'green', 'blue']
const ease = (t) => {
  t = clamp01(t)
  return t * t * (3 - 2 * t)
}
function normalFilter(src, item, doc) {
  const { type, filter: f } = item
  const adjustment = { type, ...f }
  if (type === 'curves' || type === 'levels') {
    const channels = [],
      values = []
    if (!f.adjustments?.length) return src
    for (const entry of f.adjustments)
      for (const key of entry.channels) {
        const index = names.indexOf(key)
        if (index < 0) continue
        if (type === 'levels') channels[index] = entry
        else if (entry.curve) channels[index] = entry.curve.map(({ x, y }) => ({ input: x, output: y }))
        else values[index] = entry.values
      }
    Object.assign(adjustment, { channels, values })
  }
  const fn = makeColorTransform(adjustment, doc)
  if (!fn) return
  const out = src.slice(),
    p = [0, 0, 0]
  for (let i = 0; i < src.length; i += 4) {
    fn(p, src[i], src[i + 1], src[i + 2])
    out[i] = p[0]
    out[i + 1] = p[1]
    out[i + 2] = p[2]
  }
  return out
}
function channels(src, f) {
  const out = src.slice(),
    col = [0, 0, 0]
  for (let i = 0; i < src.length; i += 4) {
    let r = src[i],
      g = src[i + 1],
      b = src[i + 2]
    if (f.inputMode === 'hsb') {
      const v = b,
        s = g,
        h = r
      r = v * (1 + s * (hue(h) - 1))
      g = v * (1 + s * (hue(h - 1 / 3) - 1))
      b = v * (1 + s * (hue(h + 1 / 3) - 1))
    } else if (f.inputMode === 'hsl') {
      hslToRgb(col, r, g, b)
      r = col[0]
      g = col[1]
      b = col[2]
    }
    if (f.rowOrder === 'rgb') {
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
    } else {
      const lo = Math.min(r, g, b),
        hi = Math.max(r, g, b),
        hsb = f.rowOrder === 'hsb'
      out[i] = hueOf(r, g, b, lo, hi)
      out[i + 1] = hi === lo ? 0 : (hi - lo) / (hsb ? hi : 1 - Math.abs(hi + lo - 1))
      out[i + 2] = hsb ? hi : (hi + lo) / 2
    }
  }
  return out
}
function ntsc(src) {
  const out = src.slice()
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i],
      g = src[i + 1],
      b = src[i + 2],
      y = 0.299 * r + 0.587 * g + 0.114 * b
    const chroma = Math.hypot(0.596 * r - 0.275 * g - 0.321 * b, 0.212 * r - 0.523 * g + 0.311 * b)
    if (chroma < 1e-8) continue
    const scale = clamp01(Math.min(0.5, 1.1 - y, y + 0.16) / chroma)
    for (let c = i; c < i + 3; c++) out[c] = y + (src[c] - y) * scale
  }
  return out
}
function colorMix(hsl) {
  const names = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta', 'red']
  const anchor = [0, 30, 60, 120, 180, 240, 275, 320, 360]
  const extract = (key) => names.map((k) => (hsl[key]?.[k] || 0) / 100)
  const h = extract('hue'),
    s = extract('saturation'),
    l = extract('luminance')
  return (p, r, g, b) => {
    const hi = Math.max(r, g, b),
      lo = Math.min(r, g, b),
      angle = hueOf(r, g, b, lo, hi) * 360
    let j = 0
    while (j < 7 && angle > anchor[j + 1]) j++
    const t = ease((angle - anchor[j]) / (anchor[j + 1] - anchor[j]))
    const mix = (a) => a[j] * (1 - t) + a[j + 1] * t
    const sat = (hi - lo) / Math.max(0.0001, 1 - Math.abs(hi + lo - 1)),
      v = (hi + lo) * 0.5
    hslToRgb(
      p,
      wrap((angle + mix(h) * 30) / 360),
      clamp01(sat * (1 + mix(s))),
      clamp01(v + mix(l) * sat * 0.45),
    )
  }
}
function grading(g) {
  const wheel = (f) =>
    f
      ? [0, -1 / 3, 1 / 3].map(
          (t) => ((hue((f.hue || 0) / 360 + t) - 0.5) * (f.saturation || 0)) / 100 + (f.luminance || 0) / 200,
        )
      : [0, 0, 0]
  const a = wheel(g.shadows),
    b = wheel(g.midtones),
    c = wheel(g.highlights),
    d = wheel(g.global)
  const blend = 0.3 + (g.blending ?? 50) / 125
  return (p, r, green, blue) => {
    const y = clamp01(lum(r, green, blue) + (g.balance || 0) / 230)
    const lo = 1 - ease(y / blend),
      hi = 1 - ease((1 - y) / blend),
      mid = 1 - lo - hi
    const scale = 1 - Math.abs(2 * y - 1) * 0.5
    p[0] = r
    p[1] = green
    p[2] = blue
    for (let k = 0; k < 3; k++) p[k] += scale * (d[k] + a[k] * lo + b[k] * mid + c[k] * hi)
  }
}
// An independent approximation for the desktop preview. Retain Camera Raw's
// own descriptor keys and process version for re-editing in Photoshop.
function camera(src, w, h, f) {
  const {
    temperature = 0,
    tint = 0,
    exposure = 0,
    contrast = 0,
    highlights = 0,
    shadows = 0,
    whites = 0,
    blacks = 0,
    texture = 0,
    clarity = 0,
    dehaze = 0,
    vibrance = 0,
    saturation = 0,
    pointCurve,
    parametricCurve: pc,
    noiseReduction: nr,
    postCropVignette: vig,
    grain,
    sharpening: sharp,
  } = f
  const t = temperature / 100,
    mag = tint / 100,
    ev = 2 ** exposure
  const gain = [2 ** (t * 0.75 + mag * 0.3), 2 ** (-mag * 0.45), 2 ** (-t * 0.85 + mag * 0.3)].map(
    (v) => v * ev,
  )
  const mix = f.hsl && colorMix(f.hsl),
    grade = f.colorGrading && grading(f.colorGrading)
  const tilt = contrast / 100
  const tone = (l) => {
    const y = clamp01(l)
    const sh = ((1 - ease(y / 0.68)) * shadows) / 100,
      hi = (ease((y - 0.33) / 0.67) * highlights) / 100
    let v = y + (sh + hi) * y * (1 - y) * 1.2 + tilt * (y - 0.5) * 4 * y * (1 - y)
    v += (blacks / 500) * (1 - ease(y / 0.42)) + (whites / 500) * ease((y - 0.58) / 0.42)
    if (pc) {
      const split = (pc.midtoneSplit ?? 50) / 100,
        d = (pc.shadowSplit ?? 25) / 100,
        u = (pc.highlightSplit ?? 75) / 100
      const a = (1 - ease(y / (d || 0.01))) * (pc.shadows || 0) + ease(y / (d || 0.01)) * (pc.darks || 0)
      const b =
        (1 - ease((y - u) / (1 - u || 0.01))) * (pc.lights || 0) +
        ease((y - u) / (1 - u || 0.01)) * (pc.highlights || 0)
      v += (((1 - ease((y - split + 0.25) * 2)) * a + ease((y - split + 0.25) * 2) * b) * y * (1 - y)) / 100
    }
    return l + v - y
  }
  let a = src.slice()
  if (nr?.luminance || nr?.color) {
    const low = bilateral(src, w, h, 3, 0.18)
    const l = (nr.luminance || 0) / 100,
      c = (nr.color || 0) / 100
    for (let i = 0; i < a.length; i += 4) {
      const dy = lum(low[i] - a[i], low[i + 1] - a[i + 1], low[i + 2] - a[i + 2])
      for (let j = i; j < i + 3; j++) a[j] += dy * l + c * (low[j] - a[j] - dy)
    }
  }
  const temp = [0, 0, 0]
  for (let i = 0; i < a.length; i += 4) {
    const r = toSRGB(toLinear(a[i]) * gain[0]),
      g = toSRGB(toLinear(a[i + 1]) * gain[1]),
      b = toSRGB(toLinear(a[i + 2]) * gain[2])
    const l = lum(r, g, b),
      target = tone(l)
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    const sat = (1 + saturation / 100) * (1 + (vibrance / 100) * (1 - clamp01(spread))) * (1 + dehaze / 250)
    const adjust = (x) => target + (x - l) * sat + (dehaze / 165) * (l - 0.7)
    temp[0] = adjust(r)
    temp[1] = adjust(g)
    temp[2] = adjust(b)
    if (mix) mix(temp, temp[0], temp[1], temp[2])
    if (grade) grade(temp, temp[0], temp[1], temp[2])
    for (let c = 0; c < 3; c++) a[i + c] = temp[c]
  }
  if (pointCurve) {
    const fn = makeColorTransform({ type: 'curves', channels: names.map((k) => pointCurve[k]) })
    for (let i = 0; i < a.length; i += 4) {
      fn(temp, a[i], a[i + 1], a[i + 2])
      a[i] = temp[0]
      a[i + 1] = temp[1]
      a[i + 2] = temp[2]
    }
  }
  for (const [strength, r] of [
    [texture, 2],
    [clarity, Math.max(5, Math.min(w, h) / 36)],
  ]) {
    if (!strength) continue
    const base = smooth(a, w, h, r)
    for (let i = 0; i < a.length; i += 4) {
      const d = (lum(a[i] - base[i], a[i + 1] - base[i + 1], a[i + 2] - base[i + 2]) * strength) / 75
      for (let j = i; j < i + 3; j++) a[j] += d
    }
  }
  if (sharp?.amount)
    a = sharpen(a, smooth(a, w, h, sharp.radius ?? 1), {
      threshold: (sharp.masking || 0) * 0.5,
      amount: sharp.amount / 100,
    })
  if (vig?.amount || grain?.amount) {
    const mid = (vig?.midpoint ?? 50) / 100,
      feather = Math.max(0.01, (vig?.feather ?? 50) / 100)
    const p = 2 ** (1 - (vig?.roundness || 0) / 150),
      size = 1 + (grain?.size ?? 25) / 25,
      rough = (grain?.roughness ?? 50) / 100
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i += 4) {
        const r =
          ((Math.abs((x + 0.5) / w - 0.5) * 2) ** p + (Math.abs((y + 0.5) / h - 0.5) * 2) ** p) ** (1 / p)
        const v = ((vig?.amount || 0) * ease((r - mid * 1.4 + feather * 0.15) / feather)) / 100
        const n =
          ((grain?.amount || 0) *
            ((valueNoise(x / size, y / size, 14) - 0.5) * (1 - rough) + (noise(x, y, 412) - 0.5) * rough)) /
          280
        for (let j = i; j < i + 3; j++) a[j] += v * (v < 0 ? a[j] : 1 - a[j]) + n
      }
  }
  return a
}
export function toneFilter(src, w, h, item, doc) {
  switch (item.type) {
    case 'levels':
    case 'brightness/contrast':
    case 'curves':
      return normalFilter(src, item, doc)
    case 'hsb/hsl':
      return channels(src, item.filter)
    case 'ntsc colors':
      return ntsc(src)
    case 'camera raw':
      return camera(src, w, h, item.filter)
    case 'invert':
    case 'solarize': {
      const a = src.slice()
      for (let i = 0; i < a.length; i += 4)
        for (let j = i; j < i + 3; j++) if (item.type === 'invert' || a[j] > 0.5) a[j] = 1 - a[j]
      return a
    }
  }
}
