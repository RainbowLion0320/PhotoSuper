import { blurPlane } from './planes.js'
import { clamp01, lum } from './blend.js'
import { check } from './surface.js'

const clamp = (v, max) => (v < 0 ? 0 : v > max ? max : v)
const bound = (v, max) => Math.max(1, Math.min(Math.round(v) || 1, max))

// At small radii compute the normalized, truncated Gaussian directly. For
// wide kernels use constant-time box passes matched to the desired variance.
function gaussian(a, w, h, r) {
  if (r <= 0) return a
  if (r >= 2) return blurPlane(a, w, h, r, 3, true)
  const n = Math.round(r * 2.5)
  if (!n) return a
  const kernel = new Float64Array(2 * n + 1)
  let total = 0
  for (let i = -n; i <= n; i++) total += kernel[i + n] = Math.exp((-i * i) / (2 * r * r))
  for (let i = 0; i < kernel.length; i++) kernel[i] /= total
  const tmp = new Float32Array(a.length)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      let sum = 0
      for (let j = -n; j <= n; j++) sum += kernel[j + n] * a[y * w + clamp(x + j, w - 1)]
      tmp[i] = sum
    }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      let sum = 0
      for (let j = -n; j <= n; j++) sum += kernel[j + n] * tmp[clamp(y + j, h - 1) * w + x]
      a[i] = sum
    }
  return a
}
export function smooth(src, w, h, r, box = false, independent = false) {
  const out = new Float32Array(src.length)
  const a = new Float32Array(w * h)
  for (let c = 3; c >= 0; c--) {
    for (let i = 0, j = 0; i < a.length; i++, j += 4)
      a[i] = c === 3 || independent ? src[j + c] : src[j + c] * src[j + 3]
    if (box) blurPlane(a, w, h, Math.sqrt((r * (r + 1)) / 3), 1, true)
    else gaussian(a, w, h, r)
    for (let i = 0, j = 0; i < a.length; i++, j += 4)
      out[j + c] = independent || c === 3 || out[j + 3] <= 1e-8 ? a[i] : a[i] / out[j + 3]
  }
  return out
}
function average(src, independent) {
  let r = 0,
    g = 0,
    b = 0,
    total = 0
  for (let i = 0; i < src.length; i += 4) {
    const a = independent ? 1 : src[i + 3]
    r += src[i] * a
    g += src[i + 1] * a
    b += src[i + 2] * a
    total += a
  }
  if (total === 0) return src
  const out = src.slice()
  r /= total
  g /= total
  b /= total
  for (let i = 0; i < src.length; i += 4) {
    out[i] = r
    out[i + 1] = g
    out[i + 2] = b
  }
  return out
}
function convolve(src, w, h, weights, divisor = 1, offset = 0, blurAlpha = false) {
  const out = src.slice(),
    d = Math.sqrt(weights.length),
    r = (d - 1) / 2
  check(Number.isInteger(r) && r <= 16 && divisor, '无效的卷积参数')
  const taps = []
  for (let i = 0; i < weights.length; i++)
    if (weights[i]) taps.push([(i % d) - r, Math.floor(i / d) - r, weights[i] / divisor])
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      let red = 0,
        green = 0,
        blue = 0,
        a = 0
      for (let t = 0; t < taps.length; t++) {
        const tap = taps[t],
          j = (clamp(y + tap[1], h - 1) * w + clamp(x + tap[0], w - 1)) * 4
        const weight = tap[2]
        if (blurAlpha) {
          const k = weight * src[j + 3]
          red += src[j] * k
          green += src[j + 1] * k
          blue += src[j + 2] * k
          a += k
        } else {
          const k = src[j + 3] > 0 ? j : i
          red += src[k] * weight
          green += src[k + 1] * weight
          blue += src[k + 2] * weight
        }
      }
      if (blurAlpha) {
        out[i + 3] = a
        if (a > 1e-8) {
          red /= a
          green /= a
          blue /= a
        }
      }
      out[i] = red + offset
      out[i + 1] = green + offset
      out[i + 2] = blue + offset
    }
  return out
}
// Monotone deque gives linear work independent of the radius. Transparent
// pixels are treated as white in the minimum pass and black in the maximum.
export function extremumPlane(a, w, h, r, high) {
  r = bound(r, 16384)
  const tmp = new Float32Array(a.length),
    q = new Int32Array(Math.max(w, h))
  function rows(input, out, len, count, stride, step) {
    for (let line = 0, base = 0; line < count; line++, base += step) {
      let head = 0,
        tail = 0,
        n = 0
      for (let x = 0; x < len; x++) {
        const right = Math.min(x + r, len - 1)
        while (n <= right) {
          const v = input[base + n * stride]
          while (
            head < tail &&
            (high ? input[base + q[tail - 1] * stride] <= v : input[base + q[tail - 1] * stride] >= v)
          )
            tail--
          q[tail++] = n++
        }
        while (head < tail && q[head] < x - r) head++
        out[base + x * stride] = input[base + q[head] * stride]
      }
    }
  }
  rows(a, tmp, w, h, 1, w)
  rows(tmp, a, h, w, w, 1)
  return a
}
function extrema(src, w, h, r, high) {
  const a = new Float32Array(w * h),
    out = new Float32Array(src.length)
  for (let c = 0; c < 4; c++) {
    for (let i = 0; i < a.length; i++)
      a[i] = c === 3 || src[4 * i + 3] > 0 ? src[4 * i + c] : high ? -1e20 : 1e20
    extremumPlane(a, w, h, r, c === 3 ? !high : high)
    for (let i = 0; i < a.length; i++) out[4 * i + c] = Math.abs(a[i]) < 1e18 ? a[i] : 0
  }
  return out
}
// Sliding histograms with two-level rank lookups. Use exact adaptive order
// statistics for small neighborhoods, including floating point HDR input.
function rank(src, w, h, r, threshold, alpha, includeHidden) {
  const out = src.slice(),
    size = 2 * r + 1
  if (r <= 2) {
    const a = new Float32Array(size * size)
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i += 4) {
        for (let c = 0; c < (alpha ? 4 : 3); c++) {
          let count = 0
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
              const j = (clamp(y + dy, h - 1) * w + clamp(x + dx, w - 1)) * 4
              if (includeHidden || c === 3 || src[j + 3] > 0) a[count++] = src[j + c]
            }
          if (!count) continue
          for (let j = 1; j < count; j++) {
            let at = j
            const v = a[at]
            while (at > 0 && a[at - 1] > v) {
              a[at] = a[at - 1]
              at--
            }
            a[at] = v
          }
          const v = a[count >> 1]
          if (Math.abs(src[i + c] - v) >= threshold) out[i + c] = v
        }
      }
    return out
  }
  const bins = new Int32Array(256),
    groups = new Int32Array(16)
  const ids = new Uint8Array(w * h),
    values = new Float64Array(256)
  for (let c = 0; c < (alpha ? 4 : 3); c++) {
    let low = 0,
      high = 1
    for (let i = c; i < src.length; i += 4) {
      low = Math.min(low, src[i])
      high = Math.max(high, src[i])
    }
    const scale = 255 / (high - low)
    for (let i = 0; i < ids.length; i++) ids[i] = Math.round((src[i * 4 + c] - low) * scale)
    let count = 0
    const addColumn = (x, y, delta) => {
      const ix = clamp(x, w - 1)
      for (let j = -r; j <= r; j++) {
        const k = clamp(y + j, h - 1) * w + ix
        if (!includeHidden && c !== 3 && src[4 * k + 3] === 0) continue
        const bin = ids[k]
        bins[bin] += delta
        groups[bin >> 4] += delta
        count += delta
        values[bin] += delta * src[4 * k + c]
      }
    }
    for (let y = 0; y < h; y++) {
      bins.fill(0)
      groups.fill(0)
      values.fill(0)
      count = 0
      addColumn(0, y, r + 1)
      for (let j = 1; j <= r; j++) addColumn(j, y, 1)
      for (let x = 0; x < w; x++) {
        if (x) {
          addColumn(x - r - 1, y, -1)
          addColumn(x + r, y, 1)
        }
        if (!count) continue
        let n = count >> 1,
          coarse = 0
        while (n >= groups[coarse]) n -= groups[coarse++]
        let fine = coarse * 16
        while (n >= bins[fine]) n -= bins[fine++]
        const v = values[fine] / bins[fine],
          i = (y * w + x) * 4 + c
        if (Math.abs(src[i] - v) >= threshold) out[i] = v
      }
    }
  }
  return out
}
export function bilateral(src, w, h, r, threshold, quality = 'medium') {
  const out = src.slice()
  r = Math.max(0.1, Math.min(200, r))
  const max = quality === 'high' ? 9 : quality === 'low' ? 3 : 5
  const step = Math.max(1, Math.ceil(r / max))
  const n = Math.min(max, Math.ceil(r / step))
  const spatial = [],
    sx = [],
    sy = []
  for (let y = -n; y <= n; y++)
    for (let x = -n; x <= n; x++) {
      const dx = Math.round((x * r) / n),
        dy = Math.round((y * r) / n)
      if ((dx === 0 && dy === 0) || dx * dx + dy * dy > (r + 0.5) ** 2) continue
      sx.push(dx)
      sy.push(dy)
      spatial.push(Math.exp(-(dx * dx + dy * dy) / (r * r)))
    }
  const factor = 1 / Math.max(1e-8, threshold * threshold * 2)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      if (!src[i + 3]) continue
      let red = src[i],
        green = src[i + 1],
        blue = src[i + 2],
        sum = 1
      for (let t = 0; t < spatial.length; t++) {
        const j = (clamp(y + sy[t], h - 1) * w + clamp(x + sx[t], w - 1)) * 4
        const d =
          ((src[j] - src[i]) ** 2 + (src[j + 1] - src[i + 1]) ** 2 + (src[j + 2] - src[i + 2]) ** 2) * factor
        if (d > 8) continue
        const k = src[j + 3] * spatial[t] * Math.exp(-d)
        sum += k
        red += src[j] * k
        green += src[j + 1] * k
        blue += src[j + 2] * k
      }
      out[i] = red / sum
      out[i + 1] = green / sum
      out[i + 2] = blue / sum
    }
  return out
}
function denoise(src, w, h, f) {
  const level = f.channelDenoise.find((s) => s.channels?.includes('composite')) || {}
  const detail = (level.preserveDetails ?? 60) / 100,
    strength = level.amount / 10
  const diff = bilateral(src, w, h, 1 + (f.removeJpegArtifact ? 2 : 0) + strength * 3, 0.32 - 0.28 * detail)
  const low = smooth(diff, w, h, 1)
  const out = src.slice()
  for (let i = 0; i < src.length; i += 4) {
    const delta = lum(diff[i] - src[i], diff[i + 1] - src[i + 1], diff[i + 2] - src[i + 2])
    for (let c = i; c < i + 3; c++)
      out[c] +=
        delta * strength +
        (diff[c] - src[c] - delta) * f.reduceColorNoise +
        (diff[c] - low[c]) * f.sharpenDetails
  }
  return out
}
function edge(src, w, h, kind, f, expanded = false, depth = 8) {
  const out = src.slice()
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      if (!src[i + 3]) continue
      const t = y ? i - w * 4 : i,
        b = y + 1 < h ? i + w * 4 : i,
        left = x ? -4 : 0,
        right = x + 1 < w ? 4 : 0
      for (let c = 0; c < 3; c++) {
        const a = src[i + c]
        const sample = (j) => {
          if (kind === 'find edges') {
            // Evaluate the Sobel gradient on a white matte, preserving
            // the separate coverage plane of the layer.
            const value = 1 + src[j + 3] * (src[j + c] - 1)
            return depth === 8 ? Math.round(value * 255) / 255 : value
          }
          return src[j + 3] || (expanded && kind === 'trace contour') ? src[j + c] : a
        }
        if (kind === 'trace contour') {
          // Lower traces the brighter pixel next to a darker one. A
          // sample on the selected level belongs to the brighter half.
          const lower = f.edge === 'lower',
            level = Math.fround(f.level / 255)
          const side = (j) => sample(j) >= level === lower
          out[i + c] = side(i) && (!side(i + left) || !side(i + right) || !side(t) || !side(b)) ? 0 : 1
          continue
        }
        const dx =
          sample(t + right) +
          2 * sample(i + right) +
          sample(b + right) -
          sample(t + left) -
          2 * sample(i + left) -
          sample(b + left)
        const dy =
          sample(b + left) +
          2 * sample(b) +
          sample(b + right) -
          sample(t + left) -
          2 * sample(t) -
          sample(t + right)
        const magnitude = clamp01(Math.sqrt(dx * dx + dy * dy))
        if (kind === 'find edges')
          out[i + c] = 1 - (depth === 8 ? Math.floor(magnitude * 255 + 1e-5) / 255 : magnitude)
        else if (kind === 'smart blur')
          out[i + c] = f.mode === 'edge only' ? magnitude : Math.max(a, magnitude)
        else
          out[i + c] =
            a + magnitude * (4 * a - sample(i + left) - sample(i + right) - sample(t) - sample(b)) * 0.25
      }
    }
  return out
}
export function sharpen(src, base, f, smart = false) {
  const out = src.slice(),
    threshold = f.threshold / 255
  for (let i = 0; i < src.length; i += 4) {
    if (!src[i + 3]) continue
    let strength = f.amount
    if (smart) {
      const l = lum(src[i], src[i + 1], src[i + 2])
      const sub = (f, v) => (f ? f.fadeAmount * clamp01(1 - v / Math.max(0.01, f.tonalWidth)) : 0)
      strength *= 1 - sub(f.shadow, l) - sub(f.highlight, 1 - l)
    }
    for (let c = i; c < i + 3; c++) {
      const v = src[c] - base[c]
      if (Math.abs(v) > threshold) out[c] += strength * v
    }
  }
  return out
}
export function neighborhood(src, w, h, item, expanded = false, depth = 8) {
  const { type, filter: f } = item
  const r = Math.max(0.001, Math.min(1000, f?.radius?.value ?? f?.radius ?? 1))
  switch (type) {
    case 'average':
      return average(src, expanded)
    case 'gaussian blur':
      return smooth(src, w, h, r)
    case 'box blur':
      return smooth(src, w, h, Math.round(r), true, expanded)
    case 'blur':
      return convolve(src, w, h, [0, 1, 0, 1, 4, 1, 0, 1, 0], 8, 0, true)
    case 'blur more':
      return convolve(src, w, h, [1, 2, 1, 2, 4, 2, 1, 2, 1], 16, 0, true)
    case 'surface blur':
      return bilateral(src, w, h, r, f.threshold / 255, 'high')
    case 'smart blur': {
      const b = bilateral(src, w, h, r, f.threshold / 255, f.quality)
      return f.mode === 'normal' ? b : edge(b, w, h, type, f)
    }
    case 'custom':
      return convolve(src, w, h, f.matrix, f.scale, f.offset / 255)
    case 'high pass': {
      const a = smooth(src, w, h, r, false, expanded)
      for (let i = 0; i < a.length; i += 4) {
        for (let c = i; c < i + 3; c++) a[c] = 128 / 255 + src[c] - a[c]
        a[i + 3] = src[i + 3]
      }
      return a
    }
    case 'maximum':
    case 'minimum':
      return extrema(src, w, h, r, type === 'maximum')
    case 'median':
    case 'dust and scratches':
      return rank(
        src,
        w,
        h,
        bound(r, 500),
        (f.threshold || 0) / 255,
        type === 'median',
        expanded && type === 'median',
      )
    case 'despeckle':
      return bilateral(src, w, h, 1.5, 0.12)
    case 'reduce noise':
      return denoise(src, w, h, f)
    case 'sharpen':
      return convolve(src, w, h, [0, -1, 0, -1, 8, -1, 0, -1, 0], 4)
    case 'sharpen more':
      return convolve(src, w, h, [-1, -1, -1, -1, 16, -1, -1, -1, -1], 8)
    case 'sharpen edges':
    case 'find edges':
    case 'trace contour':
      return edge(src, w, h, type, f, expanded, depth)
    case 'unsharp mask':
    case 'smart sharpen': {
      if (f.blur === 'motion blur') return
      let b = smooth(src, w, h, r * (f.blur === 'lens blur' ? 0.62 : 1))
      if (f.moreAccurate || f.blur === 'lens blur') {
        const t = smooth(b, w, h, r * 0.6)
        for (let i = 0; i < b.length; i += 4) for (let c = i; c < i + 3; c++) b[c] += 0.3 * (b[c] - t[c])
      }
      return sharpen(src, b, f, type === 'smart sharpen')
    }
  }
}
