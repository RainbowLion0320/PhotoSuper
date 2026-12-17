import { visibleMask } from './raw-regions.js'
import { rawSettings } from './raw-options.js'
import { cameraView, lumaField, boxMean } from './raw-geometry.js'
import { smooth, clamp01, zoneWriters } from './raw-mask.js'
import {
  rgbTransfer,
  lumaWeights,
  autoEV,
  estimatedKelvin,
  balanceGains,
  curves,
  profileToPreview,
  colorMixer,
  splitTone,
} from './raw-color.js'
import { check } from './surface.js'

const hash = (x, y) => {
  let a = Math.imul(x + 7, 1779033703) ^ Math.imul(y + 101, 3144134277)
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d)
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b)
  return ((a ^ (a >>> 16)) >>> 0) / 4294967295 - 0.5
}
function grain(x, y, o) {
  const g = o.grainSize * 0.067 + 1,
    s = o.grainRoughness * 0.01
  return (hash(Math.floor(x / g), Math.floor(y / g)) * (1 - s) + hash(x, y) * s) * o.grain * 0.0015
}
function lensFalloff(o, w, h) {
  if (!o.vignette) return
  const inner = 0.05 + 0.011 * o.midpoint
  const f = 0.002 + 0.012 * o.feather
  const p = 2 ** (1 - o.roundness * 0.009)
  const weight = o.vignette * 0.025
  const ax = o.roundness > 0 ? (w / Math.min(w, h) - 1) * o.roundness * 0.01 : 0
  const ay = o.roundness > 0 ? (h / Math.min(w, h) - 1) * o.roundness * 0.01 : 0
  return (u, v) => {
    const x = Math.abs(2 * u - 1) * (1 + ax),
      y = Math.abs(2 * v - 1) * (1 + ay)
    const d = p === 2 ? Math.sqrt(x * x + y * y) : (x ** p + y ** p) ** (1 / p)
    return 2 ** (weight * smooth((d - inner) / f + 0.5))
  }
}
function shapeTone(y, o, p) {
  // Work on scene luminance until the transfer function. The linear
  // setting has no shoulder, preserving negative and over-range samples.
  if (!(y > 1e-8)) return 1
  let z = y
  const t = o.tone
  if (t === 'standard' || t === 'portrait' || t === 'landscape' || t === 'mono' || t === 'film') {
    const b = t === 'film' ? 1.25 : t === 'portrait' ? 1.65 : 1.52
    z = (b * y * (1 + y * 0.065)) / (1 + y * b)
  } else if (t === 'neutral' && y > 0.82) z = 0.82 + 0.18 * (1 - Math.exp((0.82 - y) / 0.18))
  const c = (t === 'landscape' ? 15 : t === 'film' ? -14 : 0) + p.contrast
  if (c) z = 0.18 * (z / 0.18) ** (2 ** (c * 0.004))
  const v = z / (z + 0.36)
  const stops =
    (p.shadows * (1 - smooth((v - 0.025) / 0.47)) +
      p.highlights * smooth((v - 0.34) / 0.45) +
      p.whites * smooth((v - 0.58) / 0.33) +
      p.blacks * (1 - smooth(v / 0.23))) *
    0.013
  if (stops) z *= 2 ** stops
  return z / y
}
function detailFields(view, o, luma) {
  const { width: w, height: h, data } = view
  const any = (k) => o[k] || o.masks.some((m) => m.enabled !== false && m[k])
  if (!o.sharpening && !any('texture') && !any('clarity')) return
  const scale = Math.min(1, w / view.target.width)
  const mean = lumaField(data, w, h, luma)
  const fine = o.sharpening || any('texture') ? boxMean(mean, w, h, scale * o.sharpenRadius) : null
  const medium = any('texture') ? boxMean(mean, w, h, scale * 5) : null
  const wide = any('clarity') ? boxMean(mean, w, h, Math.min(46, Math.max(2, Math.min(w, h) * 0.018))) : null
  return (i, p) => {
    const y = mean[i]
    if (y < 0.00001) return 1
    let amount = 0
    if (o.sharpening) {
      const diff = y - fine[i]
      const edge = Math.abs(diff) / (0.02 + Math.abs(y))
      const mask = o.sharpenMask ? smooth((edge - o.sharpenMask * 0.002) / 0.08) : 1
      amount += mask * o.sharpening * 0.011 * diff * (0.65 + 0.014 * o.sharpenDetail)
    }
    if (medium && p.texture) amount += (fine[i] - medium[i]) * p.texture * 0.012
    if (wide && p.clarity) amount += (y - wide[i]) * p.clarity * 0.009
    return Math.max(0.1, Math.min(4, 1 + amount / (y + 0.02)))
  }
}
function linearRecipe(o) {
  return (
    o.tone === 'linear' &&
    !o.contrast &&
    !o.highlights &&
    !o.shadows &&
    !o.whites &&
    !o.blacks &&
    !o.vibrance &&
    !o.saturation &&
    !o.dehaze &&
    !o.masks.length &&
    !o.grain &&
    !o.darks &&
    !o.lights &&
    !o.curveShadows &&
    !o.curveHighlights &&
    !Object.keys(o.curves).length &&
    !Object.keys(o.grade).length &&
    !Object.keys(o.mixer).length
  )
}
export function developFrame(frame, input = {}, options = {}) {
  const o = rawSettings(input)
  check(frame.profile === o.profile, '请按新的颜色空间重新解码 RAW')
  const preview = !!options.previewSize
  const view = options.view ?? cameraView(frame, o, options.previewSize)
  const { width, height, data, alpha, target } = view
  const weights = lumaWeights[o.profile]
  const [r0, g0, b0] = weights
  const [toRGB, linear] = rgbTransfer(o.profile)
  const [screen] = rgbTransfer('srgb')
  const output = preview ? 8 : o.depth
  const display = preview ? profileToPreview(o.profile) : null
  const auto = o.autoExposure ? autoEV(data, weights) : 0
  const ev = auto + o.exposure
  const baseline =
    o.tone === 'linear' || o.tone === 'neutral' || o.autoExposure
      ? 0
      : Math.min(4, Math.max(-4, frame.info?.baselineExposure || 0))
  const brightness = 2 ** (ev + baseline)
  const cast =
    o.kelvin && frame.balancedKelvin !== o.kelvin ? Math.log2(o.kelvin / estimatedKelvin(frame.info)) * 75 : 0
  const balance = balanceGains(o.temperature + cast, o.tint)
  const regions = o.masks.map((m) => visibleMask(m, o.crop, target.fullWidth, target.fullHeight))
  const mix = colorMixer(o.mixer),
    zones = zoneWriters(regions, width, height, options.mask)
  const active = zones ? { ...o } : o
  const processCurves = curves(o),
    grade = splitTone(o)
  const details = detailFields(view, o, weights)
  const falloff = lensFalloff(o, width, height)
  const pixels =
    output === 32
      ? new Float32Array(width * height * 4)
      : output === 16
        ? new Uint16Array(width * height * 4)
        : new Uint8ClampedArray(width * height * 4)
  const hist = preview || options.histogram ? Array.from({ length: 4 }, () => new Uint32Array(256)) : null
  const simple = linearRecipe(o)
  const linearOut = output === 32,
    range = output === 16 ? 65535 : 255
  const rgb = [0, 0, 0]
  const preset = o.tone === 'landscape' ? 16 : o.tone === 'portrait' ? -5 : o.tone === 'film' ? -16 : 0
  let min = Infinity,
    max = -Infinity,
    shadow = 0,
    highlight = 0
  for (let y = 0, n = 0; y < height; y++) {
    if (zones && y % 64 === 0) zones.prepare(y, Math.min(y + 64, height))
    const v = (y + 0.5) / height
    for (let x = 0; x < width; x++, n++) {
      if (alpha && alpha[n] === 0) continue
      const u = (x + 0.5) / width
      let r = data[3 * n],
        g = data[3 * n + 1],
        b = data[3 * n + 2]
      let k = brightness,
        gains = balance
      if (zones) {
        zones.adjust(n, u, v, clamp01(screen(r)), clamp01(screen(g)), clamp01(screen(b)), active, o)
        if (active.exposure !== o.exposure) k *= 2 ** Math.min(8, Math.max(-8, active.exposure - o.exposure))
        if (active.temperature !== o.temperature || active.tint !== o.tint)
          gains = balanceGains(active.temperature + cast, active.tint)
      }
      if (details) k *= details(n, active)
      if (falloff) k *= falloff(u, v)
      r *= k * gains[0]
      g *= k * gains[1]
      b *= k * gains[2]
      if (simple && linearOut) {
        rgb[0] = r
        rgb[1] = g
        rgb[2] = b
      } else {
        const f = shapeTone(r * r0 + g * g0 + b * b0, o, active)
        rgb[0] = toRGB(r * f)
        rgb[1] = toRGB(g * f)
        rgb[2] = toRGB(b * f)
        if (!simple) {
          if (active.dehaze) {
            const haze = Math.max(
              -0.35,
              Math.min(0.45, active.dehaze * 0.004 * Math.max(0.25, 1 - Math.max(0, Math.min(...rgb)))),
            )
            for (let i = 0; i < 3; i++) rgb[i] = (rgb[i] - 0.65 * haze) / (1 - haze)
          }
          if (processCurves) processCurves(rgb)
          if (mix) mix(rgb)
          const l = rgb[0] * r0 + rgb[1] * g0 + rgb[2] * b0
          if (active.saturation || o.vibrance || preset || o.tone === 'mono') {
            const sat = clamp01(Math.max(...rgb) - Math.min(...rgb))
            const scale =
              o.tone === 'mono'
                ? 0
                : Math.max(0, 1 + (active.saturation + preset + o.vibrance * (1 - sat)) / 100)
            for (let i = 0; i < 3; i++) rgb[i] = l + (rgb[i] - l) * scale
          }
          if (grade) {
            const at = Math.round(clamp01(l) * 1024) * 3
            for (let i = 0; i < 3; i++) rgb[i] += grade[at + i]
          }
          if (o.tone === 'film') {
            rgb[0] = rgb[0] * 0.92 + 0.064
            rgb[1] = rgb[1] * 0.9 + 0.052
            rgb[2] = rgb[2] * 0.83 + 0.089
          }
          if (o.grain) {
            const noise = grain(
              Math.floor((x * target.width) / width),
              Math.floor((y * target.height) / height),
              o,
            )
            for (let i = 0; i < 3; i++) rgb[i] += noise
          }
        }
        if (display) display(rgb)
        if (linearOut) for (let i = 0; i < 3; i++) rgb[i] = linear(rgb[i])
      }
      const darkest = Math.min(rgb[0], rgb[1], rgb[2]),
        lightest = Math.max(rgb[0], rgb[1], rgb[2])
      min = Math.min(min, darkest)
      max = Math.max(max, lightest)
      if (darkest <= 0) shadow++
      if (lightest >= 1) highlight++
      for (let i = 0; i < 3; i++) {
        pixels[n * 4 + i] = linearOut ? rgb[i] : Math.round(clamp01(rgb[i]) * range)
        if (hist) hist[i][Math.round(clamp01(linearOut ? toRGB(rgb[i]) : rgb[i]) * 255)]++
      }
      if (hist) {
        const y = rgb[0] * r0 + rgb[1] * g0 + rgb[2] * b0
        hist[3][Math.round(clamp01(linearOut ? toRGB(y) : y) * 255)]++
      }
      pixels[n * 4 + 3] = linearOut
        ? alpha
          ? alpha[n] / 255
          : 1
        : alpha
          ? Math.round((alpha[n] * range) / 255)
          : range
    }
  }
  check(
    Number.isFinite(min) && Number.isFinite(max) && Math.max(Math.abs(min), Math.abs(max)) <= 3.4e38,
    '显影区域没有有效样本，请检查裁剪、透视和曝光',
  )
  return {
    width,
    height,
    depth: output,
    data: pixels,
    target,
    histogram: hist,
    mask: zones?.overlay,
    profile: preview ? 'srgb' : o.profile,
    autoEV: auto,
    baselineEV: baseline,
    shadow,
    highlight,
    min,
    max,
  }
}
