import { clamp01 } from './blend.js'
import { profileTags } from './color-profile.js'
import { trc } from './color-trc.js'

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
  let i = 1
  const last = curve.length - 1
  const decode = curve.length === count + 1 ? curve : samples((x) => sample(curve, x))
  const encode = samples((x) => {
    while (i < last && curve[i] < x) i++
    const t = curve[i] > curve[i - 1] ? clamp01((x - curve[i - 1]) / (curve[i] - curve[i - 1])) : 0
    return (i - 1 + t) / last
  })
  const value = { decode, encode }
  grayTables.set(key, value)
  return value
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
  const value = { decode: samples((x) => x ** (key / 256)), encode: samples((x) => x ** (256 / key)) }
  if (rgbTables.size >= 24) rgbTables.delete(rgbTables.keys().next().value)
  rgbTables.set(key, value)
  return value
}
