import { profileTags } from './color-profile.js'
import { curveTables, trc } from './color-trc.js'
import { scenePrimaries, toXYZ } from './scene-color.js'
import { multiply3 } from './transform-plane.js'
import { inverseMatrix } from './projective.js'
import { clamp01 } from './blend.js'

const cache = new WeakMap()
const max = 32768
const channels = ['r', 'g', 'b']

// ICC.1 matrix profiles store the three primaries as columns in D50 XYZ.
// A photographic filter uses XYZ relative to the paper white of each axis.
function rgbMatrix(tags) {
  const cols = channels.map((k) => {
    const data = tags.get(k + 'XYZ')
    if (!data || data.length < 20) return
    const view = new DataView(data.buffer, data.byteOffset, data.length)
    if (view.getUint32(0) !== 0x58595a20) return
    return [8, 12, 16].map((i) => view.getInt32(i) / 65536)
  })
  if (!cols.every(Boolean)) return
  return [0, 1, 2].map((i) => cols.map((v) => v[i]))
}
function relativeRGB(rows, reference) {
  if (!rows) return
  const basis = rows.map((row, i) => {
    const white = reference?.[i] ?? row[0] + row[1] + row[2]
    if (white < 1e-5) return
    return row.map((v) => v / white)
  })
  if (!basis.every((row) => row && row.every((v) => Math.abs(v) < 16))) return
  try {
    const inv = inverseMatrix(basis.flat())
    if (inv.some((v) => !Number.isFinite(v) || Math.abs(v) > 100)) return
    return { basis, inverse: [inv.slice(0, 3), inv.slice(3, 6), inv.slice(6)] }
  } catch {
    return
  }
}
// HDR document values are scene-linear in their native primaries. Undo
// the chromatic adaptation to the D50 connection space, using the chad
// matrix when present and the v2 media white point otherwise.
const bradford = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
const d50 = [0.9642, 1, 0.8249]
const connectionWhite = [63190 / 65536, 1, 54061 / 65536]
// The integer conversion to white-relative XYZ and back uses the same
// fixed reference for all three-channel profiles (measured on neutral ramps).
const integerWhite = [0.96420426, 1, 0.82490698]
const triplets = (m) => [m.slice(0, 3), m.slice(3, 6), m.slice(6)]
const rowSums = (rows) => rows.map((row) => row[0] + row[1] + row[2])
function adapt(from, to) {
  const cone = (p, i) => bradford[i] * p[0] + bradford[i + 1] * p[1] + bradford[i + 2] * p[2]
  const factors = [0, 3, 6].map((i) => cone(to, i) / cone(from, i))
  if (!factors.every((k) => k > 0 && k < 10)) return
  return multiply3(
    inverseMatrix(bradford),
    bradford.map((x, i) => x * factors[Math.floor(i / 3)]),
  )
}
function nativeMatrix(tags, rows) {
  const chad = tags.get('chad')
  if (chad?.length >= 44) {
    const v = new DataView(chad.buffer, chad.byteOffset, chad.length)
    if (v.getUint32(0) === 0x73663332)
      return inverseMatrix(Array.from({ length: 9 }, (_, i) => v.getInt32(8 + i * 4) / 65536))
  }
  const wt = tags.get('wtpt')
  if (!wt || wt.length < 20) return
  const v = new DataView(wt.buffer, wt.byteOffset, wt.length)
  if (v.getUint32(0) !== 0x58595a20) return
  return adapt(
    rowSums(rows),
    [8, 12, 16].map((i) => v.getInt32(i) / 65536),
  )
}

// Recover standard working-space chromaticities before the ICC s15Fixed16
// rounding. This matters near black on pure gamma profiles. Only match if
// all primaries and the native white agree. Keep arbitrary matrices intact.
function standardSpace(native) {
  const xy = []
  for (let c = 0; c < 4; c++) {
    const [x, y, z] = c === 3 ? rowSums(native) : native.map((r) => r[c])
    const s = x + y + z
    if (!(s > 1e-5)) return
    xy.push(x / s, y / s)
  }
  const romm = [0.7347, 0.2653, 0.1596, 0.8404, 0.0366, 0.0001, 0.3457, 0.3585]
  const a98 = [0.64, 0.33, 0.21, 0.71, 0.15, 0.06, 0.3127, 0.329]
  for (const def of [scenePrimaries.srgb, scenePrimaries.p3, a98, romm]) {
    if (!def.every((q, j) => Math.abs(q - xy[j]) < 0.0001)) continue
    const m = toXYZ(def)
    if (def === romm) {
      const [x, y, z] = d50
      return triplets(toXYZ([...def.slice(0, 6), x / (x + y + z), y / (x + y + z)]))
    }
    return triplets(multiply3(adapt(rowSums(triplets(m)), d50), m))
  }
}
function coordinates(tags, hdr, whiteReference = integerWhite) {
  const rows = rgbMatrix(tags)
  if (!rows) return
  try {
    const undo = nativeMatrix(tags, rows)
    if (!undo) return relativeRGB(rows)
    const native = triplets(multiply3(undo, rows.flat()))
    const precise = standardSpace(native)
    if (!precise) return relativeRGB(hdr ? native : rows)
    if (!hdr) return relativeRGB(precise, whiteReference)
    // Photoshop linearizes a nonlinear HDR profile on import. Its new
    // media white is on the inclusive working grid instead of s15Fixed16.
    const white = rowSums(native)
    const curve = trc(tags.get('rTRC'))
    const linear = curve && Math.abs(curve(0.5) - 0.5) < 1e-6
    const wp = white.map((v) => (linear ? v / white[1] : Math.round((v / white[1]) * max - 1e-7) / max))
    const scene = adapt(connectionWhite, wp)
    return scene ? relativeRGB(triplets(multiply3(scene, precise.flat()))) : undefined
  } catch {
    return
  }
}
export function sceneRGB(profile, untagged = false) {
  if (untagged && !profile) {
    // The default sRGB working space is first stored in s15Fixed16,
    // then linearized for the HDR engine. Do not tag the document here.
    const standard = triplets(toXYZ(scenePrimaries.srgb))
    const wp = rowSums(standard).map((v) => Math.floor(Math.round(v * 65536) / 2) / max)
    return relativeRGB(triplets(multiply3(adapt(connectionWhite, wp), standardSpace(standard).flat())))
  }
  if (!profile?.matrix || !profile.bytes) return
  return coordinates(profileTags(profile.bytes), true)
}
function matrixProfile(profile) {
  const tags = profileTags(profile.bytes)
  if (tags.has('A2B1') || tags.has('D2B1')) return
  const matrices = coordinates(tags, false)
  if (!matrices) return
  const shared = new Map()
  const curves = channels.map((c) => {
    const bytes = tags.get(c + 'TRC')
    if (!bytes) return
    if (!shared.has(bytes.byteOffset)) shared.set(bytes.byteOffset, curveTables(trc(bytes)))
    return shared.get(bytes.byteOffset)
  })
  if (curves.every(Boolean)) return { ...matrices, curves }
}
export function workingRGB(profile) {
  if (!profile?.matrix || !profile.bytes) return
  if (!cache.has(profile.bytes)) cache.set(profile.bytes, matrixProfile(profile))
  return cache.get(profile.bytes)
}

// The filter's forward and reverse conversions use slightly different
// white points. On a 15-bit working grid even a single rounded XYZ level
// can change multiple shadow codes after inverse gamma. Older files use
// the actual s15Fixed16 primary tags, including their row-sum rounding.
const filterSpaces = [new WeakMap(), new WeakMap()]
export function filterRGB(profile, legacy) {
  const space = workingRGB(profile)
  if (!space) return
  const cache = filterSpaces[legacy ? 1 : 0]
  if (cache.has(space)) return cache.get(space)
  const tags = profileTags(profile.bytes)
  const relative = legacy ? relativeRGB(rgbMatrix(tags)) : coordinates(tags, false, connectionWhite)
  if (!relative) return space
  const basis = relative.basis.map((row, i) =>
    row.map((value) => (value * connectionWhite[i]) / integerWhite[i]),
  )
  const result = { basis, inverse: relative.inverse, curves: space.curves }
  cache.set(space, result)
  return result
}

export function encodeRGB({ input, output }, v) {
  const p = clamp01(v) * max
  if (p === 0 || p === max) return p / max
  // Interpolating the first few inverse gamma samples would break shadows
  // on gamma 2.2 displays. Locate the original transfer interval instead.
  if (p < 32) {
    let low = 0,
      high = max
    while (high - low > 1) {
      const mid = (low + high) >>> 1
      if (input[mid] < v) low = mid
      else high = mid
    }
    const a = input[low],
      b = input[high]
    return (low + (b > a ? clamp01((v - a) / (b - a)) : 0)) / max
  }
  const i = p | 0
  return output[i] + (output[i + 1] - output[i]) * (p - i)
}
