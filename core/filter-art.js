import { clamp01, lum, noise } from './blend.js'
import { wrap } from './colors.js'
import { bilateral } from './filter-neighborhood.js'
import { grain } from './filter-grain.js'
import { cellular } from './filter-lattice.js'
import { mezzotint } from './filter-mezzotint.js'
import { clouds } from './filter-texture.js'
import { fibers } from './filter-fibers.js'
const rad = Math.PI / 180
const clamp = (v, max) => Math.max(0, Math.min(max - 1, v))
const point = (x, y, w, h) => (clamp(y, h) * w + clamp(x, w)) * 4
const lerp = (a, b, t) => a + (b - a) * t
const ease = (n) => n * n * (3 - 2 * n)
const light = (src, i) => lum(src[i], src[i + 1], src[i + 2])
function mosaic(src, w, h, size) {
  const out = new Float32Array(src.length)
  size = Math.max(1, Math.round(size))
  for (let y = 0; y < h; y += size)
    for (let x = 0; x < w; x += size) {
      const x1 = Math.min(w, x + size),
        y1 = Math.min(h, y + size)
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let v = y; v < y1; v++)
        for (let u = x, i = (v * w + x) * 4; u < x1; u++, i += 4) {
          const t = src[i + 3]
          r += src[i] * t
          g += src[i + 1] * t
          b += src[i + 2] * t
          a += t
        }
      if (!a) continue
      r /= a
      g /= a
      b /= a
      a /= (y1 - y) * (x1 - x)
      for (let v = y; v < y1; v++)
        for (let u = x, i = (v * w + x) * 4; u < x1; u++, i += 4) {
          out[i] = r
          out[i + 1] = g
          out[i + 2] = b
          out[i + 3] = a
        }
    }
  return out
}
// Radius in units of the dot lattice pitch. Once neighbouring dots
// overlap, count only the part of a disk inside its square cell.
function screenRadius(ink) {
  if (ink <= Math.PI / 4) return Math.sqrt(ink / Math.PI)
  let lo = 0.5,
    hi = Math.SQRT1_2
  for (let k = 0; k < 17; k++) {
    const r = (lo + hi) / 2,
      r2 = r * r
    const area = Math.PI * r2 - 4 * (r2 * Math.acos(0.5 / r) - 0.5 * Math.sqrt(r2 - 0.25))
    if (area < ink) lo = r
    else hi = r
  }
  return (lo + hi) * 0.5
}
// Integral of the upper semicircle, used only on boundary pixels.
function areaTo(x, r, r2) {
  return 0.5 * (x * Math.sqrt(Math.max(0, r2 - x * x)) + r2 * Math.asin(Math.min(x / r, 1)))
}
function coverage(x, y, r, r2) {
  if (x * x + y * y >= r2) return 0
  if ((x + 1) * (x + 1) + (y + 1) * (y + 1) <= r2) return 1
  const a = Math.max(x, Math.min(x + 1, Math.sqrt(Math.max(0, r2 - (y + 1) * (y + 1)))))
  const b = Math.min(x + 1, Math.sqrt(Math.max(0, r2 - y * y)))
  return clamp01(a - x + areaTo(b, r, r2) - areaTo(a, r, r2) - y * (b - a))
}
function halftone(src, w, h, f, mode, expanded) {
  const out = src.slice(),
    max = Math.max(1, Math.round(f.radius)),
    pitch = max * Math.SQRT2
  const angles = [f.angle1, f.angle2, f.angle3, f.angle4]
  const gray = mode === 'Grayscale' || mode === 'Duotone'
  let x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0
  for (let y = 0, k = 3; y < h; y++)
    for (let x = 0; x < w; x++, k += 4)
      if (src[k] > 0) {
        if (x < x0) x0 = x
        if (y < y0) y0 = y
        if (x >= x1) x1 = x + 1
        y1 = y + 1
      }
  if (x0 >= x1 || y0 >= y1) return out
  const cx = Math.floor(w / 2),
    cy = Math.floor(h / 2),
    rx = w / 2 + max + 1,
    ry = h / 2 + max + 1
  for (let i = 0; i < src.length; i += 4) out[i] = out[i + 1] = out[i + 2] = 1
  for (let c = 0; c < (gray ? 1 : 3); c++) {
    // The angular scale is empirical. Small changes in it shift a whole
    // dot by a pixel when a lattice coordinate falls near a half integer.
    const t = (angles[c] * 3.142) / 180,
      a = Math.cos(t) * pitch,
      b = Math.sin(t) * pitch
    // Intersect each lattice row with the inflated source bounds, including
    // portrait documents and long strips without visiting an enclosing square.
    const rows = Math.ceil((Math.abs(b) * rx + Math.abs(a) * ry) / (pitch * pitch))
    for (let v = -rows; v <= rows; v++) {
      let lo = -Infinity,
        hi = Infinity
      if (Math.abs(a) > 1e-8) {
        lo = Math.max(lo, (v * b) / a - rx / Math.abs(a))
        hi = Math.min(hi, (v * b) / a + rx / Math.abs(a))
      }
      if (Math.abs(b) > 1e-8) {
        lo = Math.max(lo, (-v * a) / b - ry / Math.abs(b))
        hi = Math.min(hi, (-v * a) / b + ry / Math.abs(b))
      }
      for (let u = Math.ceil(lo); u <= hi; u++) {
        const x = cx + Math.round(u * a - v * b),
          y = cy + Math.round(u * b + v * a)
        const left = Math.max(x0, x - max),
          right = Math.min(x1, x + max),
          top = Math.max(y0, y - max),
          bottom = Math.min(y1, y + max)
        if (left >= right || top >= bottom) continue
        // Photoshop stores extrapolated colors inside the filter input bounds.
        // Ordinary RGBA may have arbitrary RGB under zero alpha.
        let sum = 0,
          weight = 0
        for (let j = top; j < bottom; j++)
          for (let i = left, k = (j * w + left) * 4 + c; i < right; i++, k += 4) {
            const alpha = expanded ? 1 : src[k + 3 - c]
            sum += src[k] * alpha
            weight += alpha
          }
        const ink = weight ? clamp01(1 - sum / weight) : 0
        if (!ink) continue
        const r = pitch * screenRadius(ink),
          r2 = r * r,
          d = Math.ceil(r)
        for (let j = Math.max(top, y - d); j < Math.min(bottom, y + d); j++) {
          const dy = j < y ? y - j - 1 : j - y
          for (
            let i = Math.max(left, x - d), k = (j * w + i) * 4 + c;
            i < Math.min(right, x + d);
            i++, k += 4
          ) {
            out[k] = Math.min(out[k], 1 - coverage(i < x ? x - i - 1 : i - x, dy, r, r2))
          }
        }
      }
    }
  }
  if (gray) for (let i = 0; i < out.length; i += 4) out[i + 1] = out[i + 2] = out[i]
  return out
}
export function valueNoise(x, y, seed) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    u = ease(wrap(x)),
    v = ease(wrap(y))
  return lerp(
    lerp(noise(ix, iy, seed), noise(ix + 1, iy, seed), u),
    lerp(noise(ix, iy + 1, seed), noise(ix + 1, iy + 1, seed), u),
    v,
  )
}
function flare(src, w, h, f) {
  const out = src.slice(),
    { x: cx, y: cy } = f.position
  const scale = Math.max(w, h),
    intensity = f.brightness / 100
  const strength = f.lensType === '105mm prime' ? 0.7 : f.lensType === '32mm prime' ? 1.4 : 1
  const pops = [
    [-0.6, 0.055, 0.25, [0.5, 0.35, 0.09]],
    [0.55, 0.027, 0.36, [0.19, 0.46, 0.23]],
    [1.3, 0.048, 0.32, [0.1, 0.19, 0.6]],
    [1.65, 0.12, 0.2, [0.8, 0.28, 0.12]],
    [2.25, 0.08, 0.24, [0.1, 0.46, 0.34]],
    [2.5, 0.21, 0.16, [0.65, 0.14, 0.23]],
  ]
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const u = (x - w * cx) / scale / strength,
        v = (y - h * cy) / scale / strength
      const r = Math.hypot(u, v),
        t = Math.atan2(v, u)
      const core = Math.exp(-r * r * 1500) * 1.5,
        glow = 0.012 / (0.019 + r * r * 5)
      const rays = Math.pow(Math.cos(t * 7), 22) * Math.exp(-r * 22) * 0.9
      const streak = f.lensType === 'movie prime' ? Math.exp(-Math.abs(v) * 410 - Math.abs(u) * 6) : 0
      let red = core + glow + rays + streak * 0.28,
        green = core + glow * 0.63 + rays * 0.94 + streak * 0.56,
        blue = core + glow * 0.4 + rays * 0.8 + streak
      for (const [k, size, amt, tint] of pops) {
        const a = u - (k * (0.5 - cx) * w) / scale / strength,
          b = v - (k * (0.5 - cy) * h) / scale / strength
        const d = Math.sqrt(a * a + b * b) / size
        const v0 = amt * (Math.exp(-((1 - d) ** 2) * 220) + 0.32 * clamp01(6 - 6 * d))
        red += tint[0] * v0
        green += tint[1] * v0
        blue += tint[2] * v0
      }
      out[i] += (1 - src[i]) * red * intensity
      out[i + 1] += (1 - src[i + 1]) * green * intensity
      out[i + 2] += (1 - src[i + 2]) * blue * intensity
    }
  return out
}
function diffusion(src, w, h, f) {
  if (f.mode === 'anisotropic') {
    let a = src
    for (let k = 0; k < 4; k++) a = bilateral(a, w, h, 1.6, 0.06)
    return a
  }
  const out = src.slice()
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const dx = Math.floor(noise(x, y, f.randomSeed) * 3) - 1,
        dy = Math.floor(noise(x, y, f.randomSeed + 1) * 3) - 1
      const j = point(x + dx, y + dy, w, h)
      if (
        !src[j + 3] ||
        (f.mode === 'darken only' && light(src, j) >= light(src, i)) ||
        (f.mode === 'lighten only' && light(src, j) <= light(src, i))
      )
        continue
      for (let c = 0; c < 3; c++) out[i + c] = src[j + c]
    }
  return out
}
// A summed-area Kuwahara filter preserves brush boundaries while selecting
// the local quadrant of least luminance variance. Brush texture follows the
// local color gradient. The native PSD stores the actual oil paint settings.
function oil(src, w, h, f) {
  const size = Math.min(32, Math.max(1, Math.round(f.stylization + f.brushScale * 0.6)))
  const width = w + 1,
    n = (w + 1) * (h + 1)
  const tables = Array.from({ length: 6 }, () => new Float64Array(n))
  const [tr, tg, tb, tl, ts, ta] = tables
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const j = (y + 1) * width + x + 1,
        a = src[i + 3],
        v = light(src, i)
      tr[j] = src[i] * a
      tg[j] = src[i + 1] * a
      tb[j] = src[i + 2] * a
      tl[j] = v * a
      ts[j] = v * v * a
      ta[j] = a
      for (const t of tables) t[j] += t[j - 1] + t[j - width] - t[j - width - 1]
    }
  const out = src.slice(),
    theta = f.lightDirection * rad,
    dx = Math.cos(theta),
    dy = -Math.sin(theta)
  const amount = 0.55 + 0.045 * f.cleanliness
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      if (!src[i + 3]) continue
      let min = Infinity,
        r = 0,
        g = 0,
        b = 0
      for (let q = 0; q < 4; q++) {
        const x0 = q & 1 ? x : Math.max(0, x - size),
          x1 = q & 1 ? Math.min(w, x + size + 1) : x + 1
        const y0 = q & 2 ? y : Math.max(0, y - size),
          y1 = q & 2 ? Math.min(h, y + size + 1) : y + 1
        const a = y0 * width + x0,
          k = y0 * width + x1,
          c = y1 * width + x0,
          d = y1 * width + x1
        const sum = (t) => t[d] - t[c] - t[k] + t[a]
        const count = sum(ta)
        if (count <= 1e-7) continue
        const variance = sum(ts) / count - (sum(tl) / count) ** 2
        if (variance < min) {
          min = variance
          r = sum(tr) / count
          g = sum(tg) / count
          b = sum(tb) / count
        }
      }
      let shine = 0
      if (f.lightingOn) {
        const u = light(src, point(x + 1, y, w, h)) - light(src, point(x - 1, y, w, h))
        const v = light(src, point(x, y + 1, w, h)) - light(src, point(x, y - 1, w, h))
        const brush = Math.sin((x * v - y * u) * (1 + f.microBrush * 0.2))
        shine = f.specularity * (dx * u + dy * v) * (0.14 + brush * f.microBrush * 0.012)
      }
      out[i] = lerp(src[i], r, amount) + shine
      out[i + 1] = lerp(src[i + 1], g, amount) + shine
      out[i + 2] = lerp(src[i + 2], b, amount) + shine
    }
  return out
}
function interlace(src, w, h, f, expanded, depth) {
  const range = depth === 32 ? (v) => v : clamp01
  const out = src.slice()
  if (h < 2) return out
  // Field numbers start at 1. Only samples from the retained field
  // participate. Repeat its nearest line beyond the top and bottom.
  const odd = f.eliminate === 'odd lines',
    first = odd ? 1 : 0,
    last = h - 1 - ((h - 1 - first) & 1)
  const stride = w * 4
  const offset = (y) => Math.min(last, Math.max(first, y)) * stride
  for (let y = odd ? 0 : 1; y < h; y += 2) {
    if (f.newFieldsBy === 'duplication') {
      const p = offset(y + (odd ? 1 : -1))
      out.set(src.subarray(p, p + stride), y * stride)
      continue
    }
    const a = offset(y - 3),
      b = offset(y - 1),
      d = offset(y + 1),
      e = offset(y + 3)
    for (let x = 0; x < stride; x += 4) {
      const k = y * stride + x
      const value = (i) => 0.6 * (src[b + i] + src[d + i]) - 0.1 * (src[a + i] + src[e + i])
      const alpha = value(x + 3)
      out[k + 3] = clamp01(alpha)
      for (let c = 0; c < 3; c++) {
        const i = x + c
        out[k + c] = expanded
          ? range(value(i))
          : alpha > 1e-6
            ? range(
                (0.6 * (src[b + i] * src[b + x + 3] + src[d + i] * src[d + x + 3]) -
                  0.1 * (src[a + i] * src[a + x + 3] + src[e + i] * src[e + x + 3])) /
                  alpha,
              )
            : 0
      }
    }
  }
  return out
}
export function artFilter(src, w, h, item, mode, expanded = false, depth = 8, reader, phase) {
  const { type, filter: f } = item
  switch (type) {
    case 'crystallize':
    case 'pointillize':
      return cellular(src, w, h, item, depth, reader === 'Adobe Photoshop CS6', phase)
    case 'mosaic':
      return mosaic(src, w, h, f.cellSize.value)
    case 'color halftone':
      return halftone(src, w, h, f, mode, expanded)
    case 'mezzotint':
      return mezzotint(src, w, h, f)
    case 'facet':
      return bilateral(src, w, h, 2, 0.09)
    case 'add noise':
      return grain(src, w, h, f, depth, mode === 'Grayscale')
    case 'clouds':
    case 'difference clouds':
      return clouds(src, w, h, item, depth)
    case 'fibers':
      return fibers(src, w, h, item, depth, reader === 'Adobe Photoshop CS6')
    case 'lens flare':
      return flare(src, w, h, f)
    case 'diffuse':
      return diffusion(src, w, h, f)
    case 'oil paint':
      return oil(src, w, h, f)
    case 'de-interlace':
      return interlace(src, w, h, f, expanded, depth)
  }
}
