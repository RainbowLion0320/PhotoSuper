import { clamp01 } from './blend.js'
import { profileTags } from './color-profile.js'
import { trc } from './color-trc.js'
import { toLinear } from './colors.js'

// For exposure and grayscale gradients, both transfer directions are
// sampled at 4096 intervals, including the first interval above black.
const count = 4096
const rgbTables = new Map()
const grayTables = new WeakMap()
const untagged = {}
const samples = (fn) => Float32Array.from({ length: count + 1 }, (_, i) => fn(i / count))
export function sample(table, v) {
  const x = (table.length - 1) * clamp01(v),
    i = Math.min(Math.floor(x), table.length - 2)
  return table[i] + (table[i + 1] - table[i]) * (x - i)
}
function grayTransfer(profile) {
  const key = profile?.bytes ?? untagged
  if (grayTables.has(key)) return grayTables.get(key)
  const fn = profile?.bytes && trc(profileTags(profile.bytes).get('kTRC'))
  let curve
  if (fn) {
    curve = samples(fn)
    for (let i = 0; i <= count; i++) {
      if (
        !Number.isFinite(curve[i]) ||
        curve[i] < 0 ||
        curve[i] > 1.001 ||
        (i && curve[i - 1] - curve[i] > 0.0002)
      )
        return grayTransfer()
      if (i && curve[i - 1] > curve[i]) curve[i] = curve[i - 1]
    }
    if (curve[0] > 0.001 || curve[count] < 0.999) return grayTransfer()
  } else {
    // Untagged gray was measured with Dot Gain 15%. The working curve
    // stores 256 rounded file words, with a linear toe through word 16.
    const g = -Math.log2(0.35)
    curve = Float32Array.from({ length: 256 }, (_, i) => Math.round((i / 255) ** g * 65535) / 65535)
    curve[1] = 16 / 65535
  }
  const value = pairedTables(curve)
  grayTables.set(key, value)
  return value
}

function pairedTables(curve) {
  let i = 1
  const last = curve.length - 1
  const decode = curve.length === count + 1 ? curve : samples((x) => sample(curve, x))
  const encode = samples((x) => {
    while (i < last && curve[i] < x) i++
    const t = curve[i] > curve[i - 1] ? clamp01((x - curve[i - 1]) / (curve[i] - curve[i - 1])) : 0
    return (i - 1 + t) / last
  })
  return { decode, encode }
}

// Untagged Vibrance and smooth integer gradients use the sRGB IEC61966-2.1 sampled TRC.
// Invert the same 1024 file words and then resample in both directions.
// Directly evaluating the sRGB formula can move dark tones by several
// working levels, amplified by subsequent color adjustments.
const rgbTransfers = new WeakMap()
export function integerRGBLight(doc) {
  const p = !doc?.profileIssue && doc?.profile
  const key = p?.matrix && p.bytes && p.mode === 'RGB' && p.id !== 'srgb' ? p.bytes : untagged
  if (rgbTransfers.has(key)) return rgbTransfers.get(key)
  let result
  if (key === untagged) {
    const standard = pairedTables(
      Float64Array.from({ length: 1024 }, (_, i) => Math.round(toLinear(i / 1023) * 65535) / 65535),
    )
    result = [standard, standard, standard]
  } else {
    const tags = profileTags(key)
    result = ['rTRC', 'gTRC', 'bTRC'].map((name, k) => {
      const data = tags.get(name)
      const fn = trc(data)
      if (!fn) return integerRGBLight()[k]
      const view = new DataView(data.buffer, data.byteOffset, data.length)
      const words = view.getUint32(0) === 0x63757276 ? view.getUint32(8) : null
      // A pure power TRC has a steep inverse near black. Interpolating
      // across the first table cell would erase several shadow levels.
      const power = words === 0 ? 1 : words === 1 ? view.getUint16(12) / 256 :
        words === null && view.getUint16(8) === 0 ? view.getInt32(12) / 65536 : 0
      if (power >= 0.0625 && power <= 16) return { power }
      const n = words > 1 && words <= 65536 ? words : count + 1
      const curve = Float64Array.from({ length: n }, (_, i) => fn(i / (n - 1)))
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(curve[i]) || curve[i] < 0 || curve[i] > 1.001) return integerRGBLight()[k]
        if (i && curve[i] < curve[i - 1]) {
          if (curve[i - 1] - curve[i] > 0.0002) return integerRGBLight()[k]
          curve[i] = curve[i - 1]
        }
      }
      return curve[0] > 0.001 || curve[n - 1] < 0.999 ? integerRGBLight()[k] : pairedTables(curve)
    })
  }
  rgbTransfers.set(key, result)
  return result
}

// Photo Filter inverts the already sampled 4096-interval forward table.
// Inverting the original file TRC instead moves dark values at its knots.
const filterTransfers = new WeakMap()
export function filterLight(doc) {
  return integerRGBLight(doc).map((table) => {
    if (table.power) return
    if (!filterTransfers.has(table)) filterTransfers.set(table, pairedTables(table.decode))
    return filterTransfers.get(table)
  })
}

function gammaWord(profile) {
  // RGB uses one gamma in 8.8 fixed point rather than the display toe.
  if (!profile?.matrix || !profile.bytes) return 563
  const raw = profileTags(profile.bytes).get('rTRC')
  if (!raw || raw.length < 12) return 563
  const v = new DataView(raw.buffer, raw.byteOffset, raw.length)
  if (v.getUint32(0) === 0x63757276) {
    const n = v.getUint32(8)
    if (n === 0) return 256
    if (n === 1 && raw.length >= 14) return v.getUint16(12)
  }
  if (v.getUint32(0) === 0x70617261 && raw.length >= 16) {
    const kind = v.getUint16(8)
    if (kind === 0) return Math.round(v.getInt32(12) / 256)
    if (kind === 3 && raw.length >= 32) {
      const a = v.getInt32(16) / 65536
      const gamma = v.getInt32(12) / 65536
      if (Math.abs(a - 1) < 0.00001) return Math.round(gamma * 256)
      if (Math.abs(gamma - 1 / 0.45) < 0.001 && Math.abs(a - 0.91) < 0.002) return 482
    }
  }
  return 563
}
export function workingLight(doc) {
  const profile = doc.profileIssue ? undefined : doc.profile
  if (doc.mode === 'Grayscale') return grayTransfer(profile)
  const w = gammaWord(profile)
  const key = w >= 16 && w <= 4096 ? w : 563
  if (rgbTables.has(key)) return rgbTables.get(key)
  const value = { decode: samples((x) => x ** (key / 256)), encode: samples((x) => x ** (256 / key)),
    gamma: key / 256 }
  if (rgbTables.size >= 24) rgbTables.delete(rgbTables.keys().next().value)
  rgbTables.set(key, value)
  return value
}

// Exposure samples linear light with a rounded fixed-point inverse
// table. Retain the finer grid in the first interval above black, where
// a strong midtone lift can otherwise move shadow values by hundreds
// of working levels. Gradient map interpolation keeps its own precision.
const exposureTransfers = new WeakMap()
const dotGain20 = {}
export function exposureLight(doc, gain = 15) {
  const source = workingLight(doc)
  const gray = doc.mode === 'Grayscale'
  const untaggedGray = gray && (doc.profileIssue || !doc.profile?.bytes)
  const key = untaggedGray && gain === 20 ? dotGain20 : source
  if (exposureTransfers.has(key)) return exposureTransfers.get(key)
  let decode = source.decode
  if (untaggedGray) {
    // Untagged gray uses the working dot gain, sampled at the same 16-bit
    // knots as a tagged gray curve. Keep the gradient map's own default.
    const gamma = -Math.log2(key === dotGain20 ? 0.30 : 0.35)
    const curve = Float64Array.from({ length: 256 }, (_, i) =>
      Math.max(16 * i, Math.round((i / 255) ** gamma * 65535)) / 65535)
    decode = samples((x) => sample(curve, x))
  }
  const inverse = pairedTables(decode).encode
  const encode = Float32Array.from(inverse, (v, i) =>
    Math.round((!gray && i < 4 ? source.encode[i] : v) * 1048576) / 1048576)
  const gamma = gray ? 0 : source.gamma
  const result = { decode, encode, gamma, inverse }
  exposureTransfers.set(key, result)
  return result
}
