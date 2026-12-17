// Only process plates pass through the CMM. Layer and filter masks, sheet
// transparency and user channels represent coverage in all document modes.
import { check, number } from './surface.js'
import { sampleType, maxSample } from './channel-bytes.js'
import { clamp01, noise } from './blend.js'
import { decodeLinear, encodeLinear } from './precision.js'
import { processCodec } from './process-pixels.js'
import { sameProfile, profileOf } from './color-profile.js'
import { colorTransform } from './color-engine.js'
import { renderingOptions } from './color-view.js'
import { inkPreview } from './duotone.js'
import { toneMapper } from './mode-tone.js'

const components = { RGB: 3, CMYK: 4, Grayscale: 1, Lab: 3, Duotone: 1 }
const gray = (mode) => mode === 'Grayscale' || mode === 'Duotone'
const white = (mode, depth, i) => (mode === 'Lab' && i ? (maxSample(depth) + 1) / (2 * maxSample(depth)) : 1)
const integer = (v, max) => Math.round(clamp01(v) * max)
export function changeCoverage(a, from, to) {
  if (from === to) return a
  const result = new (sampleType(to))(a.length)
  const m = maxSample(from),
    n = maxSample(to)
  for (let i = 0; i < a.length; i++) result[i] = to === 32 ? a[i] / m : integer(a[i] / m, n)
  return result
}

// Little CMS accepts normalized RGB/Gray floats and percentage CMYK floats.
// For an untagged CMYK source or destination, use the same model as the
// layer compositor. Don't separate an image again just to raise bit depth.
function endpoint(doc, input) {
  const { mode, profile } = doc
  if (mode === 'Lab' || (mode === 'CMYK' && !profile?.[input ? 'canInput' : 'canOutput']))
    return { codec: processCodec(doc), icc: profileOf('srgb') }
  return { icc: profile || profileOf(gray(mode) ? 'sgray' : 'srgb') }
}

export function samplePlan(src, dst, options = {}) {
  const n = components[src.mode],
    m = components[dst.mode]
  check(n && m, '颜色转换的通道模型无效')
  const old = src.depth,
    depth = dst.depth,
    amax = maxSample(old),
    bmax = maxSample(depth)
  const same =
    (src.mode === dst.mode || (gray(src.mode) && gray(dst.mode))) && sameProfile(src.profile, dst.profile)
  const linear = old === 32,
    outLinear = depth === 32,
    lowering = linear && !outLinear
  const normalized = same && linear === outLinear
  const from = endpoint(src, true),
    to = endpoint(dst, false)
  if (src.duotone && !gray(dst.mode)) {
    // Expose the combined inks when converting to a color space. Grayscale
    // keeps the underlying plate even if the selected inks are non-neutral.
    const table = inkPreview(src.duotone)
    from.icc = profileOf('srgb')
    from.codec = {
      decode(c, m, y, k, out) {
        const j = 3 * Math.round(255 * clamp01(1 - c))
        out[0] = table[j]
        out[1] = table[j + 1]
        out[2] = table[j + 2]
      },
    }
  }
  const transform = sameProfile(from.icc, to.icc)
    ? null
    : colorTransform(from.icc, to.icc, { ...renderingOptions(options), bytes: 4 })
  const inCMYK = from.icc.mode === 'CMYK',
    outCMYK = to.icc.mode === 'CMYK'
  const dithering = options.dither && depth === 8 && (!normalized || old > 8)
  const inWhite = Array.from({ length: n }, (_, c) => white(src.mode, old, c))
  const outWhite = Array.from({ length: m }, (_, c) => white(dst.mode, depth, c))
  const exponent = 1 / number(options.gamma ?? 1, 0.1, 10)
  const gain = 2 ** number(options.exposure ?? 0, -32, 32)
  function colors(planes, w, h, { alpha, matte = false, associate = matte, x = 0, y = 0 } = {}) {
    const size = w * h
    check(
      planes.length === n && planes.every((p) => p?.length === size) && (!alpha || alpha.length === size),
      '颜色平面尺寸不匹配',
    )
    if (normalized && !dithering && matte === associate) {
      if (old === depth) return planes
      return planes.map((p, c) => {
        if (src.mode !== 'Lab' || c === 0) return changeCoverage(p, old, depth)
        // a and b are centered at exactly 128 or 32768.
        const out = new (sampleType(depth))(size),
          ratio = (bmax + 1) / (amax + 1)
        for (let i = 0; i < size; i++) out[i] = Math.min(bmax, Math.round(p[i] * ratio))
        return out
      })
    }
    const dest = Array.from({ length: m }, () => new (sampleType(depth))(size))
    const value = [],
      buf = [],
      out = [],
      work = []
    const read = (i) => {
      const opacity = alpha ? clamp01(alpha[i] / amax) : 1
      for (let j = 0; j < n; j++) {
        const v = planes[j][i] / amax
        value[j] = matte && opacity > 0 && opacity < 1 ? inWhite[j] + (v - inWhite[j]) / opacity : v
      }
      if (n === 1) value[1] = value[2] = value[0]
      return opacity
    }
    const tone = lowering
      ? toneMapper(w, h, options, (i) => {
          const a = read(i)
          return a > 0 ? gain * (0.2126 * value[0] + 0.7152 * value[1] + 0.0722 * value[2]) : 0
        })
      : null
    for (let i = 0; i < size; i++) {
      const a = read(i)
      let v = value
      if (!normalized) {
        if (linear && !outLinear) {
          const factor = gain * tone(i, gain * (value[0] * 0.2126 + value[1] * 0.7152 + value[2] * 0.0722))
          for (let j = 0; j < n; j++) value[j] = encodeLinear(Math.max(0, value[j] * factor) ** exponent)
        } else if (linear && transform) {
          for (let j = 0; j < n; j++) value[j] = encodeLinear(value[j])
        }
        if (from.codec) {
          from.codec.decode(1 - value[0], 1 - value[1], 1 - value[2], 1 - (value[3] ?? 1), buf)
          for (let j = 0; j < 3; j++) buf[j] /= 255
          v = buf
        } else if (inCMYK) for (let j = 0; j < 4; j++) value[j] = 100 * (1 - value[j])
        if (transform) {
          transform.pixel(v[0], v[1] ?? 0, v[2] ?? 0, v[3] ?? 0, out)
          v = out
        }
        if (to.codec) {
          to.codec.encode(v[0], v[1], v[2], work)
          for (let j = 0; j < m; j++) work[j] = 1 - work[j]
          v = work
        } else if (outCMYK) for (let j = 0; j < m; j++) v[j] = 1 - v[j] / 100
        if (outLinear && (!linear || transform)) for (let j = 0; j < m; j++) v[j] = decodeLinear(v[j])
      }
      const offset = dithering ? (noise(x + (i % w), y + Math.floor(i / w), 17) - 0.5) / bmax : 0
      for (let j = 0; j < m; j++) {
        let q = v[j]
        if (normalized && src.mode === 'Lab' && j) q = (q / inWhite[j]) * outWhite[j]
        if (!outLinear) q = clamp01(q)
        if (associate && a > 0 && a < 1) q = outWhite[j] + a * (q - outWhite[j])
        check(Number.isFinite(q), '图像包含非有限色值，无法安全转换')
        dest[j][i] = outLinear ? q : integer(q + offset, bmax)
      }
    }
    return dest
  }
  return {
    n,
    m,
    old,
    depth,
    colors,
    coverage: (a) => changeCoverage(a, old, depth),
    same: normalized && old === depth,
  }
}
