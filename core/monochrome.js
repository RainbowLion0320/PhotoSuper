import { clamp01, integerLum, lum, applyChroma } from './blend.js'
import { rgb } from './colors.js'
import { hueZones } from './hue-range.js'
import { workingLevel16 } from './precision-word.js'

function tintColor(a, depth, max) {
  if (!a.useTint) return
  const [r, g, b] = rgb(a.tintColor)
  if (r === g && r === b) return
  if (depth === 32) {
    const y = lum(r, g, b)
    const dr = r - y,
      dg = g - y,
      db = b - y,
      limit = -Math.min(dr, dg, db)
    return (out, v) => {
      const dark = Math.fround(v) <= Math.fround(limit)
      const scale = dark ? v / limit : 1
      // The float tint path adds the same half-byte bias to all three
      // components when it scales chroma down at the black boundary.
      if (dark) v += 0.5 / 255
      out[0] = v + dr * scale
      out[1] = v + dg * scale
      out[2] = v + db * scale
    }
  }
  const rr = Math.round(r * max),
    gg = Math.round(g * max),
    bb = Math.round(b * max)
  const y = depth === 16 ? integerLum(r, g, b, max) : Math.trunc((30 * rr + 59 * gg + 11 * bb) / 100)
  return (out, v) => applyChroma(out, rr - y, gg - y, bb - y, v, max)
}

// Split a color into neutral light, the primary with the highest
// component, and the secondary complementary to its lowest component.
export function monochrome(a, depth = 8) {
  const gain = depth === 32 ? 1 : 4096
  const weights = hueZones.map((name, i) => {
    const w = (a[name] ?? [40, 60, 40, 60, 20, 80][i]) / 100
    return depth === 32 ? w : Math.trunc(w * gain)
  })
  const max = depth === 16 ? 32768 : 255
  const channel =
    depth === 32
      ? (v) => v
      : depth === 16
        ? (v) => workingLevel16(clamp01(v))
        : (v) => Math.round(clamp01(v) * 255)
  const tint = tintColor(a, depth, max)
  return (out, r, g, b) => {
    r = channel(r)
    g = channel(g)
    b = channel(b)
    const low = Math.min(r, g, b),
      high = Math.max(r, g, b)
    const mid = r + g + b - low - high
    const base = weights[high === r ? 0 : high === g ? 2 : 4]
    const pair = weights[low === r ? 3 : low === g ? 5 : 1]
    const z = low + ((high - mid) * base + (mid - low) * pair) / gain
    const v = depth === 32 ? Math.max(0, z) : Math.max(0, Math.min(max, Math.round(z)))
    if (tint) tint(out, v)
    else out[0] = out[1] = out[2] = depth === 32 ? v : v / max
  }
}
