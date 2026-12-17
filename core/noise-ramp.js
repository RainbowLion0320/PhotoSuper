import { clamp01 } from './blend.js'
import { hslToRgb, hue } from './colors.js'

// Analytic fit to independent seeded RGB ramps. The phase is signed:
// truncating after adding distance is observably different from floor or
// rounding each component first. There are four draws for amplitude, then
// four for phase, even for an opaque ramp.
const period = 2147483647
const sine = Float64Array.from({ length: 4096 }, (_, i) => Math.sin((i * Math.PI) / 2048))
const step = Math.fround(1.18)
function coefficients(g) {
  let state = ((g.randomSeed | 0) + period * 2) % period
  const signed = () => {
    state = (state * 16807) % period
    return state / period - 0.5
  }
  const scale = (0.2 + 0.7 * clamp01(g.roughness ?? 0.5)) ** 0.15
  const terms = []
  let amplitude = 1
  for (let f = Math.fround(0.12); f < 512; f *= step) {
    const a = [signed() * amplitude, signed() * amplitude, signed() * amplitude, signed() * amplitude]
    const phase = [signed() * 4096, signed() * 4096, signed() * 4096, signed() * 4096]
    terms.push({ a, phase, f })
    amplitude *= scale
  }
  return terms
}
const limit = (v) => Math.min(32768, Math.max(0, Math.floor(v * 32768))) / 32768
const offsets = [0, -1 / 3, 1 / 3]
// Lab noise uses a different conversion from tagged document pixels. Fit
// the shadow transfer on a neutral ramp, then use the 2.2 power curve.
function tone(v) {
  return v < 0.12155 ? v * (0.57415 + v * (56.2685 - 288.134 * v)) : v ** (1 / 2.2)
}
function labComponent(t) {
  return Math.min(2, Math.max(0, t > 6 / 29 ? t ** 3 : ((t - 4 / 29) * 108) / 841))
}
function noiseLab(out, j) {
  const y = (out[j] * 100 + 16) / 116
  const X = labComponent(y + (out[j + 1] * 256 - 128) / 500)
  const Y = labComponent(y)
  const Z = labComponent(y - (out[j + 2] * 256 - 128) / 200)
  // Normalize XYZ together, then preserve relative hue when the brightest
  // or darkest RGB channel lands out of gamut. Matrix includes D50 white.
  const max = Math.max(1, X, Y, Z)
  const r = (1.89221175 * X - 0.6105343 * Y - 0.28167745 * Z) / max
  const g = (-0.94374807 * X + 1.9161415 * Y + 0.02760657 * Z) / max
  const b = (0.02766048 * X - 0.1406752 * Y + 1.11301472 * Z) / max
  const low = Math.min(r, g, b), high = Math.max(r, g, b)
  const min = clamp01(low), scale = (clamp01(high) - min) / (high - low || 1)
  out[j] = tone(min + (r - low) * scale)
  out[j + 1] = tone(min + (g - low) * scale)
  out[j + 2] = tone(min + (b - low) * scale)
}
export function noiseTable(g) {
  const lut = new Float32Array(4097 * 4)
  const terms = coefficients(g)
  const min = [0, 1, 2, 3].map((k) => g.min?.[k] ?? 0)
  const width = min.map((v, k) => (g.max?.[k] ?? 1) - v)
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
    for (let k = 0; k < channels; k++) lut[j + k] = limit(min[k] + width[k] * clamp01(value[k] + 0.5))
    if (!g.addTransparency) lut[j + 3] = 1
    if (g.colorModel && g.colorModel !== 'rgb') {
      const h = lut[j], s = lut[j + 1], v = lut[j + 2]
      if (g.colorModel === 'lab') noiseLab(lut, j)
      else if (g.colorModel === 'hsl') lut.set(hslToRgb([], h, s, v), j)
      else for (let k = 0; k < 3; k++) lut[j + k] = v * (1 - s + s * hue(h + offsets[k]))
    }
  }
  return lut
}
