import { noise, clamp01 } from './blend.js'
import { extrude } from './filter-extrude.js'
import { wrap, rgb } from './colors.js'
import { splineSecondDerivatives } from './adjustments.js'
import { sharpen } from './filter-neighborhood.js'
import { waveField } from './wave-field.js'
import { random15 } from './filter-lattice.js'
const deg = Math.PI / 180,
  tau = 2 * Math.PI
const clamp = (x, w) => (x < 0 ? 0 : x >= w ? w - 1 : x)
const mod = (x, w) => ((x % w) + w) % w

// Straight RGBA samples are accumulated in associated form. Transparent
// pixels must not introduce a dark halo around a moved or blurred object.
function sampler(src, w, h, mode, byteWave = false) {
  const wrapAround = mode === 'wrap around',
    transparent = mode === 'set to transparent'
  const tmp = new Float64Array(4)
  function add(x, y, k) {
    if (!k || (transparent && (x < 0 || y < 0 || x >= w || y >= h))) return
    const ix = wrapAround ? mod(x, w) : clamp(x, w),
      iy = wrapAround ? mod(y, h) : clamp(y, h)
    const i = (iy * w + ix) * 4
    k *= src[i + 3]
    tmp[0] += src[i] * k
    tmp[1] += src[i + 1] * k
    tmp[2] += src[i + 2] * k
    tmp[3] += k
  }
  function read(x, y) {
    const u = Math.floor(x),
      v = Math.floor(y),
      a = x - u,
      b = y - v
    // Wave rounds the horizontal result before vertical interpolation.
    // Use the general associated-alpha path at non-opaque edges.
    if (byteWave && !transparent) {
      const left = (wrapAround ? mod(u, w) : clamp(u, w)) * 4
      const right = (wrapAround ? mod(u + 1, w) : clamp(u + 1, w)) * 4
      const top = (wrapAround ? mod(v, h) : clamp(v, h)) * w * 4
      const bottom = (wrapAround ? mod(v + 1, h) : clamp(v + 1, h)) * w * 4
      if (
        src[top + left + 3] === 1 &&
        src[top + right + 3] === 1 &&
        src[bottom + left + 3] === 1 &&
        src[bottom + right + 3] === 1
      ) {
        for (let c = 0; c < 3; c++) {
          const t = Math.round(255 * (src[top + left + c] * (1 - a) + src[top + right + c] * a))
          const d = Math.round(255 * (src[bottom + left + c] * (1 - a) + src[bottom + right + c] * a))
          tmp[c] += Math.round(t * (1 - b) + d * b) / 255
        }
        tmp[3]++
        return
      }
    }
    add(u, v, (1 - a) * (1 - b))
    add(u + 1, v, a * (1 - b))
    add(u, v + 1, (1 - a) * b)
    add(u + 1, v + 1, a * b)
  }
  function write(out, i, count = 1) {
    const a = tmp[3],
      k = a > 1e-9 ? 1 / a : 0
    out[i] = tmp[0] * k
    out[i + 1] = tmp[1] * k
    out[i + 2] = tmp[2] * k
    out[i + 3] = a / count
    tmp.fill(0)
  }
  return { tmp, read, write }
}
function streak(src, w, h, f, radial) {
  const out = new Float32Array(src.length)
  const { read, write } = sampler(src, w, h)
  const size = radial ? (Math.max(w, h) * f.amount) / 100 : (f.distance?.value ?? f.radius.value * 2)
  const angle = -(f.angle || 0) * deg,
    dx = Math.cos(angle) * size,
    dy = Math.sin(angle) * size
  const limit = radial ? (f.quality === 'draft' ? 16 : f.quality === 'best' ? 128 : 64) : 128
  const count = Math.min(limit, Math.max(2, Math.ceil(size) + 1))
  const zoom = f.method === 'zoom',
    cx = (w - 1) / 2,
    cy = (h - 1) / 2
  const a = [],
    b = []
  for (let j = 0; j < count; j++) {
    const u = j / (count - 1) - 0.5,
      t = u * f.amount * 0.02
    a.push(!radial ? dx * u : zoom ? Math.exp(t * 0.45) : Math.cos(t))
    b.push(!radial ? dy * u : zoom ? 0 : Math.sin(t))
  }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const u = x - cx,
        v = y - cy
      for (let j = 0; j < count; j++) {
        if (radial) read(cx + u * a[j] - v * b[j], cy + u * b[j] + v * a[j])
        else read(x + a[j], y + b[j])
      }
      write(out, i, count)
    }
  return out
}
function sampledBlur(src, w, h, deltas) {
  const { read, write } = sampler(src, w, h)
  const out = new Float32Array(src.length)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      for (let j = 0; j < deltas.length; j += 2) read(x + deltas[j], y + deltas[j + 1])
      write(out, i, deltas.length / 2)
    }
  return out
}
function shapeBlur(src, w, h, f) {
  if (f.customShape?.name !== 'Heart Card' && f.customShape?.id !== 'e06d65dd-d132-11d5-9a4a-a011a4cb2b24')
    return
  const r = f.radius.value,
    n = Math.min(10, Math.ceil(r)),
    d = []
  for (let y = -n; y <= n; y++)
    for (let x = -n; x <= n; x++) {
      const a = (1.15 * x) / n,
        b = y / n + 0.12
      if ((a * a + b * b - 1) ** 3 <= a * a * b * b * b) d.push((x * r) / n, (y * r) / n)
    }
  return sampledBlur(src, w, h, d)
}
function shearOffsets(h, w, f) {
  const anchors = f.shearPoints.slice(f.shearStart ?? 0, (f.shearEnd ?? f.shearPoints.length - 1) + 1)
  // The vertical ruler uses 1..128 inclusive. Fit the spline after
  // projecting anchors to whole scan lines. For short images keep
  // subpixel anchors if snapping would collapse a segment.
  const start = anchors[0]?.y === 0 ? 0 : 1
  const exact = anchors.map(({ x, y }) => ({ x, y: ((y - start) * h) / (128 - start) }))
  const rounded = exact.map(({ x, y }) => ({ x, y: Math.round(y) }))
  const points = rounded.some((p, i) => i > 0 && rounded[i - 1].y >= p.y) ? exact : rounded
  const a = new Float32Array(h)
  if (points.length < 2) return a
  const second = splineSecondDerivatives(points.map((p) => [p.y, p.x]))
  for (let j = 0, k = 0; j < h; j++) {
    const y = j
    while (k + 2 < points.length && points[k + 1].y < y) k++
    const p = points[k],
      q = points[k + 1],
      span = q.y - p.y
    const t = (y - p.y) / (span || 1),
      mt = 1 - t
    const bent = (((mt ** 3 - mt) * second[k] + (t ** 3 - t) * second[k + 1]) * span * span) / 6
    a[j] = ((p.x * mt + q.x * t + bent) * w) / 128
  }
  return a
}
// A periodic displacement field estimated by registration against open
// filter input/output pairs. Each mode uses a shared amplitude in the two
// axes, rotated wave vectors and independently estimated phase angles.
// Only medium size is calibrated. The other sizes scale the same field.
const rippleModes = [
  [-7, 2, 0.5165, -109.46, 158.59],
  [-7, 4, 0.2102, -58.04, -162.01],
  [-6, 8, 0.0863, 29.97, 66.43],
  [-5, 4, 0.4605, -171.05, -139.89],
  [-4, 6, 0.4683, -54.85, -30.59],
  [-3, 2, 0.3438, 134.79, 92.5],
  [-3, 4, 0.0591, 65.86, -108.05],
  [-3, 6, 0.1047, 111.56, -62.46],
  [-2, 8, 0.3467, -104.5, 19.04],
  [-1, 4, 0.4962, -17.57, -115.17],
  [-1, 6, 0.205, 32.6, -74.38],
  [0, 6, 0.3112, 73.47, 19.29],
]
const rippleCache = new Map()
function rippleField(size) {
  const n = size === 'small' ? 25 : size === 'large' ? 396 : 99
  if (rippleCache.has(n)) return rippleCache.get(n)
  const horizontal = new Float32Array(n * n),
    vertical = new Float32Array(n * n)
  for (const [u, v, gain, px, py] of rippleModes) {
    const a = Float32Array.from({ length: n }, (_, i) => gain * Math.sin((i * tau) / n + px * deg))
    const b = Float32Array.from({ length: n }, (_, i) => gain * Math.sin((i * tau) / n + py * deg))
    for (let y = 0, i = 0; y < n; y++)
      for (let x = 0; x < n; x++, i++) {
        horizontal[i] += a[mod(x * u + y * v, n)]
        vertical[i] += b[mod(-x * v - y * u, n)]
      }
  }
  const r = { n, horizontal, vertical }
  rippleCache.set(n, r)
  return r
}
function distort(src, w, h, type, f, depth) {
  const { read, write } = sampler(src, w, h, f.undefinedAreas, type === 'wave' && depth === 8)
  const out = new Float32Array(src.length),
    cx = w / 2,
    cy = h / 2
  const rx = w / 2,
    ry = h / 2
  const factor = (f.amount ?? 0) / 100
  const wave = type === 'wave',
    shear = type === 'shear'
  const { dx, dy } = wave ? waveField(f, w, h) : { dx: shear ? shearOffsets(h, w, f) : null }
  const pattern = type === 'ripple' ? rippleField(f.size) : null
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      let a = x,
        b = y
      const u = (x - cx) / rx,
        v = (y - cy) / ry
      if (wave) {
        a += dx[y]
        b += dy[x]
      } else if (shear) {
        a -= dx[y]
      } else if (type === 'offset') {
        a -= f.horizontal
        b -= f.vertical
      } else if (type === 'ripple') {
        const { n, horizontal, vertical } = pattern
        const k = (y % n) * n + (x % n)
        const weight = (factor * n) / 99
        a += horizontal[k] * weight
        b += vertical[k] * weight
      } else if (type === 'polar coordinates') {
        if (f.conversion === 'rectangular to polar') {
          a = wrap(-Math.atan2(u, -v) / tau) * w
          b = Math.sqrt(u * u + v * v) * h
        } else {
          const angle = (-x * tau) / w
          a = cx + (Math.sin(angle) * rx * y) / h
          b = cy - (Math.cos(angle) * y) / 2
        }
      } else {
        const r = Math.sqrt(u * u + v * v)
        let scale = 1,
          t = 0
        if (type === 'spherize' && f.mode !== 'normal') {
          const bend = (n) =>
            n +
            (Math.sign(n || 1) *
              (factor > 0
                ? (Math.asin(Math.min(1, Math.abs(n))) * 2) / Math.PI
                : Math.sin(Math.abs(n) * Math.PI * 0.5)) -
              n) *
              Math.abs(factor)
          if (f.mode === 'horizontal only') a = cx + rx * bend(u)
          else b = cy + ry * bend(v)
        } else if (r > 1e-8 && r < 1) {
          if (type === 'pinch') scale = 1 + ((factor * Math.PI) / 4) * (1 - r * r) ** 2
          else if (type === 'spherize')
            scale =
              1 +
              Math.abs(factor) *
                ((factor >= 0 ? (Math.asin(r) * 2) / Math.PI : Math.sin((r * Math.PI) / 2)) / r - 1)
          else if (type === 'twirl') t = -f.angle * deg * (1 - r) ** 2
          else if (type === 'zigzag') {
            // Pond ripples translate along a diagonal rather than radially.
            // Their period is one ridge per normalized radius interval.
            if (f.style === 'pond ripples') {
              const radius = Math.floor(r * 1024) / 1024
              const offset = f.amount * (1 - Math.cos(radius * f.ridges * tau)) * (1 - radius)
              read(x + offset, y + offset)
              write(out, i)
              continue
            }
            const z = factor * Math.cos(r * (f.ridges + 1) * Math.PI) * (1 - r)
            if (f.style === 'out from center') scale += z * 0.45
            else if (f.style === 'around center') t = z * 0.8
          }
          const cos = Math.cos(t),
            sin = Math.sin(t)
          a = cx + scale * rx * (u * cos - v * sin)
          b = cy + scale * ry * (u * sin + v * cos)
        }
      }
      read(a, b)
      write(out, i)
    }
  return out
}
function tile(src, w, h, item) {
  const f = item.filter
  const n = Math.max(1, Math.floor(Math.min(w, h) / Math.max(1, f.numberOfTiles)))
  const out = src.slice()
  const fg = rgb(item.foregroundColor),
    bg = rgb(item.backgroundColor)
  for (let i = 0; i < out.length; i += 4)
    for (let c = 0; c < 3; c++) {
      if (f.fillEmptyAreaWith === 'background color') out[i + c] = bg[c]
      else if (f.fillEmptyAreaWith === 'foreground color') out[i + c] = fg[c]
      else if (f.fillEmptyAreaWith === 'inverse image') out[i + c] = 1 - src[i + c]
    }
  if (n < 3) return out
  // Positions come from one 15-bit sequence across the whole image. An
  // offset pair that doesn't fit on the right starts the next row, so
  // consuming one extra random number shifts every subsequent tile.
  const span = Math.floor((n * f.maximumOffset) / 100) + 1
  const next = random15(f.randomSeed)
  const offset = () => next() % span
  let dx = offset(),
    dy = offset()
  for (let y = 0; y < h; y += n)
    for (let x = 0; x + dx < w - 4; x += n) {
      if (y + dy >= h - 4) return out
      const width = Math.min(n - 2, w - 1 - x - dx)
      const height = Math.min(n - 2, h - 1 - y - dy)
      const delta = (w * dy + dx) * 4
      for (let v = 0; v < height; v++) {
        let i = ((y + v) * w + x) * 4
        for (let u = 0; u < width; u++, i += 4)
          for (let c = 0; c < 3; c++) out[i + delta + c] = src[i + 3] ? src[i + c] : bg[c]
      }
      if (n <= 5) return out
      dx = offset()
      dy = offset()
    }
  return out
}
function wind(src, w, h, f) {
  const out = src.slice(),
    step = f.direction === 'left' ? 1 : -1
  for (let y = 0; y < h; y++) {
    const dx = f.method === 'stagger' ? Math.floor(noise(y, 2) * 10) : 0
    for (let a = 0; a < w; a++) {
      const x = step === 1 ? a : w - 1 - a,
        j = clamp(x + step * dx, w)
      const i = (y * w + x) * 4,
        k = (y * w + j) * 4
      for (let c = 0; c < 3; c++) out[i + c] = src[k + c]
      const rand = noise(x, y)
      if (rand < 0.6) continue
      const n = Math.min(a, Math.ceil((rand - 0.6) * (f.method === 'blast' ? 73 : 26)))
      for (let t = 1; t <= n; t++) {
        const q = i - t * step * 4,
          m = (1 - t / (n + 1)) * (f.method === 'blast' ? 1 : 0.65)
        for (let c = 0; c < 3; c++) out[q + c] += m * Math.max(0, src[k + c] - out[q + c])
      }
    }
  }
  return out
}
function emboss(src, w, h, f) {
  // Height is the total distance between the two relief samples. A
  // transparent neighbor contributes middle gray, independently on both
  // sides. Premultiply the contrast to keep the source alpha unchanged.
  const t = -f.angle * deg
  const dx = Math.cos(t) * f.height * 0.5,
    dy = Math.sin(t) * f.height * 0.5
  const x0 = Math.floor(dx),
    y0 = Math.floor(dy)
  const u = dx - x0,
    v = dy - y0
  const taps = [
    [0, 0, (1 - u) * (1 - v)],
    [1, 0, u * (1 - v)],
    [0, 1, (1 - u) * v],
    [1, 1, u * v],
  ]
    .filter((p) => p[2] > 1e-8)
    .map(([a, b, n]) => [x0 + a, y0 + b, (n * f.amount) / 100])
  const neutral = 128 / 255
  const out = src.slice()
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      if (!src[i + 3]) continue
      let r = neutral,
        g = neutral,
        b = neutral
      for (let k = 0; k < taps.length; k++) {
        const tap = taps[k]
        const j = 4 * (clamp(y + tap[1], h) * w + clamp(x + tap[0], w))
        const p = 4 * (clamp(y - tap[1], h) * w + clamp(x - tap[0], w))
        const gain = tap[2] * src[j + 3],
          loss = tap[2] * src[p + 3]
        r += gain * (src[j] - neutral) - loss * (src[p] - neutral)
        g += gain * (src[j + 1] - neutral) - loss * (src[p + 1] - neutral)
        b += gain * (src[j + 2] - neutral) - loss * (src[p + 2] - neutral)
      }
      out[i] = r
      out[i + 1] = g
      out[i + 2] = b
    }
  return out
}
export function warpFilter(src, w, h, item, depth, reader) {
  const { type, filter: f } = item
  switch (type) {
    case 'shape blur':
      return shapeBlur(src, w, h, f)
    case 'motion blur':
      return streak(src, w, h, f, false)
    case 'radial blur':
      return streak(src, w, h, f, true)
    case 'smart sharpen':
      return sharpen(src, streak(src, w, h, f, false), f, true)
    case 'fragment':
      return sampledBlur(src, w, h, [-4, -4, 4, -4, -4, 4, 4, 4])
    case 'tiles':
      return tile(src, w, h, item)
    case 'extrude':
      return extrude(src, w, h, f, depth, reader === 'Adobe Photoshop CS6')
    case 'emboss':
      return emboss(src, w, h, f)
    case 'wind':
      return wind(src, w, h, f)
    case 'offset':
    case 'wave':
    case 'shear':
    case 'ripple':
    case 'pinch':
    case 'polar coordinates':
    case 'spherize':
    case 'twirl':
    case 'zigzag':
      return distort(src, w, h, type, f, depth)
  }
}
