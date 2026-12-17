// CMYK adjustment color conversions. An unbounded linear intermediate
// avoids clipping print colors to the display gamut between conversions.
import { profileOf, profileTags, renderProfile } from './color-profile.js'
import { colorTransform } from './color-engine.js'
import { inkRenderer } from './stack-native-ink.js'
import { labToXyzD50, linearToXyzD50 } from './colors.js'
import { clamp01 } from './blend.js'

const cache = new WeakMap()

// ICC v2 lut16Type. Relative CMYK input tables transform the four
// plates before multilinear interpolation of the Lab PCS. Each output
// component then passes through its own response curve.
function relativePCS(profile) {
  if (profile.pcs !== 'Lab' || !profile.version.startsWith('2.')) return
  const tags = profileTags(profile.bytes)
  if (tags.has('D2B1')) return
  const data = tags.get('A2B1')
  if (!data || data.length < 52) return
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (v.getUint32(0) !== 0x6d667432 || data[8] !== 4 || data[9] !== 3) return
  const grid = data[10],
    n = v.getUint16(48),
    m = v.getUint16(50)
  const start = 52 + n * 8,
    end = start + grid ** 4 * 6
  if (grid < 2 || n < 2 || m < 2 || n > 4096 || m > 4096 || end + 6 * m > data.length) return
  function curve(at, size, x) {
    const u = clamp01(x) * (size - 1),
      i = Math.min(size - 2, u | 0)
    const p = at + i * 2,
      a = v.getUint16(p)
    return (a + (v.getUint16(p + 2) - a) * (u - i)) / 65535
  }
  const offsets = Array.from(
    { length: 16 },
    (_, i) => 6 * (((grid * (i >> 3) + ((i >> 2) & 1)) * grid + ((i >> 1) & 1)) * grid + (i & 1)),
  )
  const u = new Float64Array(4)
  return (c, magenta, y, k, out) => {
    u[0] = c
    u[1] = magenta
    u[2] = y
    u[3] = k
    let index = 0
    for (let j = 0; j < 4; j++) {
      const x = curve(52 + 2 * j * n, n, u[j]) * (grid - 1)
      const base = Math.min(x | 0, grid - 2)
      index = index * grid + base
      u[j] = x - base
    }
    let l = 0,
      a = 0,
      b = 0
    for (let i = 0; i < 16; i++) {
      const weight =
        (i & 8 ? u[0] : 1 - u[0]) *
        (i & 4 ? u[1] : 1 - u[1]) *
        (i & 2 ? u[2] : 1 - u[2]) *
        (i & 1 ? u[3] : 1 - u[3])
      if (!weight) continue
      const p = start + index * 6 + offsets[i]
      l += weight * v.getUint16(p)
      a += weight * v.getUint16(p + 2)
      b += weight * v.getUint16(p + 4)
    }
    const light = (curve(end, m, l / 65535) * 65535) / 65280
    if (!out) return light
    const q = labToXyzD50(
      light,
      (curve(end + 2 * m, m, a / 65535) * 65535) / 32768 - 1,
      (curve(end + 4 * m, m, b / 65535) * 65535) / 32768 - 1,
    )
    out[0] = q[0]
    out[1] = q[1]
    out[2] = q[2]
    return out
  }
}

export function inkLight(doc) {
  const p = renderProfile(doc)
  if (doc.mode !== 'CMYK' || doc.profileIssue || p?.mode !== 'CMYK' || !p.canInput || !p.canOutput) return
  let entry = cache.get(p)
  if (entry) return entry
  const encode = inkRenderer(doc, { stack: false })
  const media = relativePCS(p)
  let decode,
    decodeSwatch,
    blackPoint = 0
  if (media) {
    // Both conversions go through the 0..32768 working grid. The PCS
    // lightness is rounded before computing Y, not the XYZ component.
    const black = encode(0, 0, 0, [])
    const point = (max) => black.map((x) => Math.round((1 - x) * max) / max)
    const light = Math.round(media(...point(32768)) * 32768) / 32768
    const base = labToXyzD50(light, 0, 0)[1]
    const unpack = (zero) => (c, m, y, k, out) => {
      media(c, m, y, k, out)
      out[0] = (out[0] - 0.96422 * zero) / (1 - zero)
      out[1] = (out[1] - zero) / (1 - zero)
      out[2] = (out[2] - 0.82521 * zero) / (1 - zero)
      return out
    }
    if (base >= 0 && base < 0.5) {
      // The inverse offset advances in eighths of a working word.
      // Keep the full precision of the forward transform.
      blackPoint = Math.round(base * 262144) / 262144
      decode = unpack(base)
      // Gradient stops are color records in hundredths of a percent.
      // Preserve fractional PCS values here, including out-of-gamut XYZ.
      const swatch = media(...point(10000), [])[1]
      if (swatch >= 0 && swatch < 0.5) decodeSwatch = unpack(swatch)
    }
  }
  if (!decode) {
    const tx = colorTransform(p, profileOf('linear-srgb'), { bytes: 4, intent: 'relative' })
    decode = (c, m, y, k, out) => {
      const xyz = linearToXyzD50(tx.pixel(c * 100, m * 100, y * 100, k * 100, out))
      out[0] = xyz[0]
      out[1] = xyz[1]
      out[2] = xyz[2]
      return out
    }
  }
  // Colorimetric adjustments return through the media-relative table.
  // Reverse the input black point correction before separating. For
  // profiles without a native LUT, let the ICC engine handle both ends.
  let relative
  function separateXYZ(x, y, z, out) {
    // This cache is shared between documents. The first document can
    // switch press profiles or close before the first inverse conversion.
    relative ??= inkRenderer(
      { mode: 'CMYK', profile: p },
      { stack: false, relative: true, black: !blackPoint, xyz: true },
    )
    const v = 1 - blackPoint
    return relative(x * v + 0.96422 * blackPoint, y * v + blackPoint, z * v + 0.82521 * blackPoint, out)
  }
  entry = { decode, decodeSwatch: decodeSwatch ?? decode, encode, separateXYZ }
  cache.set(p, entry)
  return entry
}
