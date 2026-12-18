import { clamp01 } from './blend.js'
import { hslToRgb, hue } from './colors.js'

// Analytic fit to independent seeded RGB ramps. The phase is signed:
// truncating after adding distance is observably different from floor or
// rounding each component first. There are four draws for amplitude, then
// four for phase, even for an opaque ramp.
const period = 2147483647
const sine = Float64Array.from({ length: 4096 }, (_, i) => Math.sin((i * Math.PI) / 2048))
const step = Math.fround(1.18)
const angleStep = (v) => Math.fround(v * Math.PI) / Math.PI
function coefficients(g) {
  let state = ((g.randomSeed | 0) + period * 2) % period
  const signed = () => {
    state = (state * 16807) % period
    // The generator wraps at 2^31 - 1, but the signed sample uses
    // a binary scale. A one-bit shift can select a different sine bin.
    return (state - 1073741823) / 2147483648
  }
  const roughness = Math.round(clamp01(g.roughness ?? 0.5) * 4096) / 4096
  const scale = (0.2 + 0.7 * roughness) ** 0.15
  const terms = []
  let amplitude = 1
  for (let f = 0.12; f < 512; f *= step) {
    const a = [signed() * amplitude, signed() * amplitude, signed() * amplitude, signed() * amplitude]
    const phase = [signed() * 4096, signed() * 4096, signed() * 4096, signed() * 4096]
    // Store the phase and frequency as float angles before converting
    // to table indices. Rounding the increment itself shifts distant bands.
    terms.push({ a, phase: phase.map(angleStep), f: angleStep(f) })
    // The first term weaker than a 16-bit step is the last one
    // included. At zero roughness this ends before the frequency cap.
    if (amplitude < 1 / 65536) break
    amplitude *= scale
  }
  return terms
}
const offsets = [0, -1 / 3, 1 / 3]
// Noise gradients in Lab go through a separate integer conversion, even
// in a tagged RGB document. Interpolate *rounded* knots on both sides
// of the matrix. Lab axes are signed before conversion to 15-bit light.
const word = 32768
function labLight(n) {
  if (n <= 0) return 0
  const v = n / word
  return Math.round(word * Math.min(2, v < 0.08 ? v * 0.110818 : ((100 * v + 16) / 116) ** 3))
}
function labTone(n) {
  const v = n / word
  // Fit of the shadow transfer from independent neutral 16-bit ramps.
  const dark = v * (0.57433876 + v * (56.25942372 - 288.07782741 * v))
  return Math.round(word * (n < 4000 ? dark : v ** (1 / 2.2)))
}
function sample(fn, n) {
  const i = n & ~7
  return Math.round((fn(i) * (8 - (n & 7)) + fn(i + 8) * (n & 7)) / 8)
}
function noiseLab(out, j, source) {
  const l = out[j] * word
  const signed = (k) => Math.trunc(source[k] - word / 2)
  // Express the a and b offsets as integer ratios (116*256/50000
  // and 116*256/20000). Decimal multiplication can fall below an
  // integral offset and truncate one level too early.
  let x = sample(labLight, l + Math.trunc((signed(1) * 29696) / 50000))
  let y = sample(labLight, l)
  let z = sample(labLight, l - Math.trunc((signed(2) * 29696) / 20000))
  const peak = Math.max(x, y, z)
  if (peak > word) {
    x = Math.floor((word * x) / peak)
    y = Math.floor((word * y) / peak)
    z = Math.floor((word * z) / peak)
  }
  // D50-normalized matrix in fixed point, with unit row sums.
  const r = y + Math.round((7750 * (x - y) - 1153 * (z - y)) / 4096)
  const g = y + Math.round((-3865 * (x - y) + 113 * (z - y)) / 4096)
  const b = y + Math.round((113 * (x - y) + 4559 * (z - y)) / 4096)
  const low = Math.min(r, g, b), high = Math.max(r, g, b)
  function tone(v) {
    // Compress out-of-gamut colors relative to the unclipped endpoint.
    if (high > word) {
      const base = Math.max(low, 0)
      v = base + Math.floor(((v - low) * (word - base)) / (high - low))
    } else if (low < 0) v = high - Math.floor(((high - v) * high) / (high - low))
    return sample(labTone, v) / word
  }
  out[j] = tone(r)
  out[j + 1] = tone(g)
  out[j + 2] = tone(b)
}
export function noiseTable(g, floatEffect = false, ditherAlpha = false) {
  const lut = new Float32Array(4097 * 4)
  const terms = coefficients(g)
  // Quantize both endpoints before interpolation. In particular, half
  // an input word can move an entire band where a channel clips.
  const min = [0, 1, 2, 3].map((k) => Math.round(word * clamp01(g.min?.[k] ?? 0)))
  const width = min.map((v, k) => Math.round(word * clamp01(g.max?.[k] ?? 1)) - v)
  const channels = g.addTransparency ? 4 : 3
  const value = new Float64Array(4)
  for (let n = 0; n <= 4096; n++) {
    value.fill(0)
    for (const { a, phase, f } of terms) {
      const delta = f * n
      for (let k = 0; k < channels; k++)
        value[k] += a[k] * sine[(phase[k] + delta) & 4095]
    }
    // Restrict the joint excursion before clamping or rescaling channels.
    // With transparency enabled the fourth coordinate participates too.
    if (g.restrictColors) {
      const d = value[0] ** 2 + value[1] ** 2 + value[2] ** 2 + (channels === 4 ? value[3] ** 2 : 0)
      if (d > 0.25) {
        const scale = 0.5 / Math.sqrt(d)
        for (let k = 0; k < channels; k++) value[k] *= scale
      }
    }
    const j = 4 * n
    for (let k = 0; k < channels; k++) {
      value[k] = min[k] + width[k] * clamp01(value[k] + 0.5)
      lut[j + k] = Math.floor(value[k]) / word
    }
    if (!g.addTransparency) lut[j + 3] = 1
    // Dithered vector opacity goes straight from the continuous noise
    // to 8.8. The color channels first go through the 15-bit device grid.
    else if (ditherAlpha) lut[j + 3] = Math.floor(value[3] * 255 / 128) / 65280
    if (g.colorModel && g.colorModel !== 'rgb') {
      const h = lut[j], s = lut[j + 1], v = lut[j + 2]
      if (g.colorModel === 'lab') noiseLab(lut, j, value)
      else if (g.colorModel === 'hsl') lut.set(hslToRgb([], h, s, v), j)
      else for (let k = 0; k < 3; k++) lut[j + k] = v * (1 - s + s * hue(h + offsets[k]))
    }
  }
  if (floatEffect) {
    // Noise overlays keep the integer paint grid even in HDR. The
    // native float transfer goes via the complementary channel, with
    // single-precision rounding both before and after subtraction.
    const scale = Math.fround(1 / 65280)
    for (let j = 0; j < lut.length; j += 4)
      for (let k = j; k < j + 3; k++) {
        const fixed = Math.round(lut[k] * 65280)
        lut[k] = 1 - Math.fround(1 - Math.fround(fixed * scale))
      }
  }
  return lut
}
