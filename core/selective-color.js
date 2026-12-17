import { clamp01 } from './blend.js'
import { hueZones } from './hue-range.js'
import { toLinear, toSRGB } from './colors.js'

const groups = [...hueZones, 'whites', 'neutrals', 'blacks']
const clampValue = (v) => Math.max(-100, Math.min(100, v || 0))
function compileInk(v, relative) {
  if (!v) return null
  if (!relative) return { numerator: -Math.sign(v) * Math.round((Math.abs(v) * 255) / 100), denominator: 255 }
  // A relative slider scales existing ink. The positive half uses an
  // inverse (white) endpoint. The negative half moves the black endpoint.
  if (v > 0) {
    const end = Math.round(25500 / (100 + v))
    return { numerator: end - 255, denominator: end }
  }
  return { numerator: 255 - Math.round((255 * (100 + v)) / 100), denominator: 255 }
}
function controls(a, key, separated) {
  const t = a[key]
  if (!t) return null
  const black = clampValue(t.k)
  const channels = separated ? ['c', 'm', 'y', 'k'] : ['c', 'm', 'y']
  const row = channels.map((k) => {
    const value = clampValue(t[k])
    // Only an additive image needs the black setting folded into
    // each colorant. Round the joint slider before scaling its endpoint.
    const amount = separated ? value : Math.round((value * (100 + black) + 100 * black) / 100)
    return compileInk(amount, a.mode !== 'absolute')
  })
  return row.some(Boolean) ? row : null
}

// 32-bit Selective Color works on a compressed scale. Diffuse white
// lies at 1/2 and scene-linear 16 at 1. The log branch has the same
// slope as sRGB at 1. Solve 15*k/expm1(k) = 2.4/1.055 for k.
const k = 3.0496964592822358
const scale = 15 / Math.expm1(k)
const compress = (x) => 0.5 * (x <= 1 ? toSRGB(x) : 1 + Math.log1p((x - 1) / scale) / k)
const expand = (x) => (x <= 0.5 ? toLinear(2 * x) : 1 + scale * Math.expm1(Math.min(88, (2 * x - 1) * k)))

function weigh(weights, red, green, blue, max) {
  const lo = Math.min(red, green, blue),
    hi = Math.max(red, green, blue)
  const mid = red + green + blue - lo - hi
  weights[0] = red === hi ? hi - mid : 0
  weights[2] = green === hi ? hi - mid : 0
  weights[4] = blue === hi ? hi - mid : 0
  weights[1] = blue === lo ? mid - lo : 0
  weights[3] = red === lo ? mid - lo : 0
  weights[5] = green === lo ? mid - lo : 0
  weights[6] = Math.max(0, 2 * lo - max)
  weights[7] = max - Math.abs(hi - max / 2) - Math.abs(lo - max / 2)
  weights[8] = Math.max(0, max - 2 * hi)
}

function selectiveHDR(terms, relative) {
  const weights = new Float64Array(9)
  const active = []
  for (const [i, row] of terms.entries()) if (row) active.push(i)
  return (out, red, green, blue) => {
    const r = compress(red),
      g = compress(green),
      b = compress(blue)
    weigh(weights, r, g, b, 1)
    // Apply the process limits to each contribution. Clamping the
    // resulting scene values to [0,1] would destroy HDR highlights.
    for (let i = 0; i < 3; i++) {
      const value = i === 0 ? r : i === 1 ? g : b
      const base = clamp01(value)
      let next = base
      for (const j of active) {
        const ink = terms[j][i]
        if (!ink || !weights[j]) continue
        const delta = ink.numerator / ink.denominator
        const target =
          delta >= 1 ? 1 : !relative && delta <= -1 ? 0 : clamp01(value + delta * (relative ? 1 - value : 1))
        next += (target - base) * weights[j]
      }
      out[i] = expand(next)
    }
  }
}

export function selective(a, depth, separated = false) {
  const relative = a.mode !== 'absolute'
  const max = depth === 16 ? 32768 : 255
  const terms = groups.map((k) => controls(a, k, separated))
  if (depth === 32 && !separated) return selectiveHDR(terms, relative)
  const weights = new Int32Array(9)
  const samples = new Int32Array(4),
    changes = new Float64Array(4)
  const count = separated ? 4 : 3
  const sample = (x) => Math.round(clamp01(x) * max)
  return (out, r, g, b, k) => {
    samples[0] = sample(r)
    samples[1] = sample(g)
    samples[2] = sample(b)
    samples[3] = separated ? sample(k) : max
    const black = samples[3]
    // File polarity is additive. Use K only to determine the color
    // family of each pixel. Plate deltas act on the original values.
    const red = Math.round((samples[0] * black) / max)
    const green = Math.round((samples[1] * black) / max)
    const blue = Math.round((samples[2] * black) / max)
    weigh(weights, red, green, blue, max)
    changes.fill(0)
    for (let j = 0; j < terms.length; j++) {
      const term = terms[j],
        w = weights[j]
      if (!term || !w) continue
      for (let i = 0; i < count; i++) {
        if (!term[i]) continue
        const { numerator, denominator } = term[i]
        const value = samples[i]
        const delta = Math.round(((relative ? max - value : max) * numerator) / denominator)
        changes[i] += w * Math.max(-value, Math.min(max - value, delta))
      }
    }
    for (let i = 0; i < count; i++) {
      const value = i === 0 ? r : i === 1 ? g : i === 2 ? b : k
      // Preserve native precision on any untouched plate.
      out[i] = changes[i] ? clamp01((samples[i] + Math.round(changes[i] / max)) / max) : value
    }
  }
}

// Colorize has its own simple black generation. A full ICC conversion
// here would alter hue and leave unexpected process inks under pure black.
export function colorizePlates(transform, depth) {
  const max = depth === 16 ? 32768 : 255
  const sample = (x) => Math.round(clamp01(x) * max)
  const limit = Math.ceil(max / 4)
  return (out, c, m, y, k) => {
    const level =
      depth === 8
        ? Math.round(
            (Math.floor((sample(Math.min(c, m, y)) + sample(Math.max(c, m, y))) / 2) * sample(k)) / max,
          ) / max
        : (Math.min(c, m, y) + Math.max(c, m, y)) * 0.5 * k
    transform(out, level, level, level)
    const black = sample(Math.max(out[0], out[1], out[2]))
    const div = Math.max(black, limit)
    for (let i = 0; i < 3; i++) out[i] = 1 - Math.floor(((black - sample(out[i])) * max) / div) / max
    out[3] = black / max
  }
}
