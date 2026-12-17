// Native image statistics use extended, linear RGB as their intermediate
// color. Converting these values through a bounded sRGB preview first would
// lose both negative skew and the hue of sums above the white point.
import { view } from './resources.js'
import { colorTransform } from './color-engine.js'
import { profileOf, renderProfile } from './color-profile.js'
import { processCodec } from './process-pixels.js'
import { toSRGB, xyzD50ToLinear } from './colors.js'

function response(t) {
  const n = Math.abs(t)
  if (n <= 216 / 24389) return t * (841 / 108) + 4 / 29
  // A tangent-continuous shoulder fitted to sums of 1..8 full-scale
  // plates. Pure cube roots make bright sums too saturated.
  const knee = 2.72817,
    power = 0.25515
  const v = n <= knee ? Math.cbrt(n) : Math.cbrt(knee) * (1 + ((n / knee) ** power - 1) / (3 * power))
  return t < 0 ? 8 / 29 - v : v
}
export function sceneLab(r, g, b, out) {
  const x = response((0.4360747 * r + 0.3850649 * g + 0.1430804 * b) / 0.96422)
  const y = response(0.2225045 * r + 0.7168786 * g + 0.0606169 * b)
  const z = response((0.0139322 * r + 0.0971045 * g + 0.7141733 * b) / 0.82521)
  out[0] = Math.min(100, Math.max(0, 116 * y - 16))
  out[1] = 500 * (x - y)
  out[2] = 200 * (y - z)
  return out
}

// A relative dye stays in D50 XYZ. The host interpolates PCS lightness
// from a fixed grid. Probes with and without black-point compensation
// show different grid spacings, especially visible in shadow separations.
function pcsCurve(steps) {
  const values = Float64Array.from({ length: 2 * steps + 1 }, (_, i) => response(i / steps))
  return (t) => {
    const u = t * steps
    if (!(u >= 0 && u < values.length - 1)) return response(t)
    const i = u | 0
    return values[i] + (values[i + 1] - values[i]) * (u - i)
  }
}
const compensated = pcsCurve(1024)
const uncorrected = pcsCurve(1536)
function relativeLab(offsetApplied) {
  const f = offsetApplied ? compensated : uncorrected
  return (X, Y, Z, out) => {
    const x = f(X / 0.96422),
      y = f(Y),
      z = f(Z / 0.82521)
    out[0] = Math.min(100, Math.max(0, 116 * y - 16))
    out[1] = 500 * (x - y)
    out[2] = 200 * (y - z)
  }
}

// Sampled response to a unit change in slope, measured with synthetic
// periodic pulses at two phases. Applying it to second differences keeps
// straight segments straight. No press colors or curves are stored here.
const divisions = 16
const responseTableSize = 4096
const slopeResponse = [
  0.2144248, 0.1845315, 0.1574337, 0.1330477, 0.1113151, 0.0921536, 0.0754345, 0.0610307, 0.0487621,
  0.0384418, 0.0298512, 0.0227897, 0.017052, 0.0124787, 0.0088858, 0.0061263, 0.0040894, 0.0025707, 0.0015373,
  0.0008455, 0.0004175, 0.0001761, 0.0000564, 0.0000111,
]
function tone(bytes, at, output, extend = false) {
  let identity = true
  for (let i = 0; i < 256; i++)
    if (bytes[at + i] !== i) {
      identity = false
      break
    }
  if (identity) return (x) => Math.max(0, Math.min(255, x))
  const knots = bytes.subarray(at, at + 256)
  const fine = new Float64Array(255 * divisions + 1)
  let head = 0,
    tail = 255
  if (output || extend) while (tail > 0 && knots[tail - 1] === 255) tail--
  if (extend) while (head < 255 && knots[head + 1] === 0) head++
  // In a steep curve followed by a fully saturated plateau Photoshop
  // falls back to the unshaped component after the last valid interval.
  const limit =
    output && tail > 1 && knots[tail] === 255 && knots[tail] - knots[tail - 2] > 2 ? tail + 1 / 32 : 255
  // Do not average a response with the padding outside its usable range.
  // Extend the final sloped interval and clip only after interpolation.
  if (!extend || head >= tail || knots[head] !== 0 || knots[tail] !== 255) {
    head = 0
    tail = 255
  }
  const knot = (i) =>
    i < head
      ? knots[head] + (i - head) * (knots[head + 1] - knots[head])
      : i > tail
        ? knots[tail] + (i - tail) * (knots[tail] - knots[tail - 1])
        : knots[i]
  for (let k = 0; k < fine.length; k++) {
    const i = (k / divisions) | 0
    const f = k - i * divisions
    let total = knot(i) + ((knot(i + 1) - knot(i)) * f) / divisions
    for (let j = -1; j <= 2; j++) {
      const delta = slopeResponse[Math.abs(f - j * divisions)]
      if (delta) total += delta * (knot(i + j - 1) - 2 * knot(i + j) + knot(i + j + 1))
    }
    fine[k] = total
  }
  // The response has sixteen intervals per adjacent input byte. The
  // final device lookup instead has 4096 intervals across the full range.
  const samples = new Float64Array(responseTableSize + 1)
  for (let k = 0; k < samples.length; k++) {
    const x = (k * (fine.length - 1)) / responseTableSize,
      i = Math.min(x | 0, fine.length - 2)
    samples[k] = Math.min(255, Math.max(0, fine[i] + (fine[i + 1] - fine[i]) * (x - i)))
  }
  return (value) => {
    const x = Math.min(255, Math.max(0, value))
    if (x > limit) return x
    const index = (x * responseTableSize) / 255,
      i = Math.min(index | 0, samples.length - 2)
    return samples[i] + (samples[i + 1] - samples[i]) * (index - i)
  }
}

// v2 Lab PCS LUT8. Inputs and the intermediate ink curves stay in the
// profile owner's space. Never substitute a table from another press.
function outputTable(profile, stack, relative, xyz, black) {
  if (profile.pcs !== 'Lab' || profile.mode !== 'CMYK' || !profile.version?.startsWith('2.')) return
  const v = view(profile.bytes)
  const count = v.getUint32(128)
  if (count > 4096 || count * 12 + 132 > v.byteLength) return
  for (let i = 0, p = 132; i < count; i++, p += 12) {
    // B2A0 is perceptual. B2A1 is media-relative colorimetric.
    if (v.getUint32(p) !== (relative ? 0x42324131 : 0x42324130)) continue
    const pos = v.getUint32(p + 4),
      length = v.getUint32(p + 8)
    if (length < 48 || pos + length > v.byteLength || v.getUint32(pos) !== 0x6d667431) return // mft1
    const bytes = profile.bytes.subarray(pos, pos + length),
      grid = bytes[10]
    const start = 48 + 3 * 256
    const end = start + 4 * grid ** 3
    if (bytes[8] !== 3 || bytes[9] !== 4 || grid < 2 || end + 4 * 256 > length) return
    const input = Array.from({ length: 3 }, (_, i) => tone(bytes, 48 + 256 * i, false))
    // Gradients keep fully saturated output curves. Only image
    // statistics switch to the unshaped component on the plateau.
    const output = Array.from({ length: 4 }, (_, i) => tone(bytes, end + 256 * i, stack, xyz))
    const scale = (grid - 1) / 255
    const lab = new Float64Array(3)
    // With an explicit media offset the caller already compensated XYZ
    // and turned off the ICC engine's own black-point compensation.
    const convert = xyz ? relativeLab(!black) : sceneLab
    function lookup(r, g, b, out) {
      convert(r, g, b, lab)
      // The neutral axes are half the full scale (128/256).
      const x = input[0](lab[0] * 2.55) * scale
      const y = input[1]((lab[1] + 128) * (255 / 256)) * scale
      const z = input[2]((lab[2] + 128) * (255 / 256)) * scale
      const i = Math.min(grid - 2, x | 0),
        j = Math.min(grid - 2, y | 0),
        k = Math.min(grid - 2, z | 0)
      const u = x - i,
        w = y - j,
        t = z - k
      const base = start + 4 * ((i * grid + j) * grid + k),
        sy = 4 * grid,
        sx = sy * grid
      for (let c = 0; c < 4; c++) {
        const p = base + c,
          a = sy + p,
          b = sx + p,
          d = b + sy
        const q00 = bytes[p] + t * (bytes[p + 4] - bytes[p])
        const q01 = bytes[a] + t * (bytes[a + 4] - bytes[a])
        const q10 = bytes[b] + t * (bytes[b + 4] - bytes[b])
        const q11 = bytes[d] + t * (bytes[d + 4] - bytes[d])
        const val = (q00 + (q01 - q00) * w) * (1 - u) + (q10 + (q11 - q10) * w) * u
        const ink = output[c](val)
        out[c] = 1 - ink / 255
      }
      return out
    }
    return lookup
  }
}
const bounded = (x) => toSRGB(Math.max(0, Math.min(1, x)))
export function inkRenderer(doc, { stack = true, relative = false, black = true, xyz = false } = {}) {
  const p = renderProfile(doc)
  if (p?.canOutput && p.mode === 'CMYK' && !doc.profileIssue) {
    const lut = outputTable(p, stack, relative, xyz, black)
    if (lut) return lut
    const tx = colorTransform(profileOf('linear-srgb'), p, {
      bytes: 4,
      intent: relative ? 'relative' : 'perceptual',
      black,
    })
    return (r, g, b, out) => {
      if (xyz) [r, g, b] = xyzD50ToLinear([r, g, b])
      tx.pixel(r, g, b, 0, out)
      for (let c = 0; c < 4; c++) out[c] = 1 - out[c] / 100
      return out
    }
  }
  const codec = processCodec(doc)
  return (r, g, b, out) => {
    if (xyz) [r, g, b] = xyzD50ToLinear([r, g, b])
    codec.encode(bounded(r), bounded(g), bounded(b), out)
    for (let c = 0; c < 4; c++) out[c] = 1 - out[c]
    return out
  }
}
