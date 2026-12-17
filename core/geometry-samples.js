import { check, dimensions, surface } from './surface.js'
import { nativeData, normalizedOutput, attachData } from './precision.js'
import { maxSample, sampleType } from './channel-bytes.js'
import { resamplePlane, translatedBy, transformedBounds } from './transform-plane.js'
import { gridTransform, sampleMap } from './raw-transform.js'
import { projectedPixels } from './projective.js'
import { imageBounds, boundsQuad, projectPoints } from './geometry-plan.js'

const clip = (v) => Math.max(0, Math.min(1, v))
const gamma = (n) => (n <= 0 ? 0 : n ** (1 / 2.2))
const linear = (n) => (n < 0 ? -((-n) ** 2.2) : n ** 2.2)
const weight = (x) => (x < 1 ? 1 + x * x * (1.5 * x - 2.5) : x < 2 ? 2 + x * (-4 + x * (2.5 - 0.5 * x)) : 0)
const axis = (m) => Math.abs(m[1]) + Math.abs(m[3]) + Math.abs(m[6]) + Math.abs(m[7]) < 1e-12
// Exact box integration, or a widened reconstruction filter when reducing.
// Input edges are clamped within the rectangle. Its outer fractional pixel
// coverage is applied separately, so an opaque photograph has no fade at
// the edge after a simple resize.
function taps(n, offset, dst, origin, start, factor, mode) {
  const result = []
  for (let k = 0; k < dst; k++) {
    const a = (start + k - offset) / factor - origin,
      b = a + 1 / factor
    const u = Math.max(0, Math.min(a, b)),
      v = Math.min(n, Math.max(a, b))
    if (v <= u) {
      result.push(null)
      continue
    }
    const center = (a + b) / 2,
      px = center - 0.5
    if (mode === 'nearest') {
      result.push(center >= 0 && center < n ? { index: Math.floor(center), coeff: [1], coverage: 1 } : null)
      continue
    }
    const coverage = clip((v - u) * Math.abs(factor))
    if (mode === 'area' && Math.abs(factor) < 1) {
      const first = Math.floor(u),
        end = Math.ceil(v),
        coeff = []
      for (let j = first; j < end; j++) coeff.push((Math.min(v, j + 1) - Math.max(u, j)) / (v - u))
      result.push({ index: first, coeff, coverage })
      continue
    }
    const cubic = mode === 'bicubic',
      scale = cubic ? Math.min(1, Math.abs(factor)) : 1
    const radius = cubic ? 2 / scale : 1
    const first = Math.max(0, Math.ceil(px - radius)),
      end = Math.min(n, Math.floor(px + radius) + 1)
    let total = 0
    const coeff = []
    for (let j = first; j < end; j++) {
      const dist = Math.abs((px - j) * scale),
        value = cubic ? weight(dist) : Math.max(0, 1 - dist)
      coeff.push(value)
      total += value
    }
    if (!coeff.length || total <= 1e-12) {
      result.push({ index: Math.max(0, Math.min(n - 1, Math.floor(center))), coeff: [1], coverage })
      continue
    }
    for (let j = 0; j < coeff.length; j++) coeff[j] /= total
    result.push({ index: first, coeff, coverage })
  }
  return result
}
function filters(src, b, m, mode) {
  return [
    taps(src.right - src.left, m[2] / m[8], b.right - b.left, src.left, b.left, m[0] / m[8], mode),
    taps(src.bottom - src.top, m[5] / m[8], b.bottom - b.top, src.top, b.top, m[4] / m[8], mode),
  ]
}
export function scalarTransform(src, data, m, b, background = 0, mode = 'bilinear') {
  const w = b.right - b.left,
    h = b.bottom - b.top,
    sw = src.right - src.left,
    sh = src.bottom - src.top
  dimensions(w, h)
  dimensions(sw, sh)
  check(data.length === sw * sh, '变换的蒙版或通道尺寸无效')
  if (!axis(m) || gridTransform(m) || mode === 'nearest')
    return resamplePlane(src, data, m, b, background, gridTransform(m) ? 'nearest' : mode)
  const [columns, rows] = filters(src, b, m, mode)
  const out = new (sampleType(src.depth))(w * h),
    max = maxSample(src.depth)
  for (let y = 0, j = 0; y < h; y++) {
    const row = rows[y]
    for (let x = 0; x < w; x++, j++) {
      const col = columns[x]
      if (!col || !row) {
        out[j] = background
        continue
      }
      let sum = 0
      for (let dy = 0, pos = row.index * sw + col.index; dy < row.coeff.length; dy++, pos += sw) {
        let line = 0
        for (let dx = 0; dx < col.coeff.length; dx++) line += col.coeff[dx] * data[pos + dx]
        sum += line * row.coeff[dy]
      }
      const value = background + (sum - background) * row.coverage * col.coverage
      out[j] = src.depth === 32 ? value : Math.round(Math.min(max, Math.max(0, value)))
    }
  }
  return out
}
function rectPixels(src, b, m, mode, depth) {
  const w = b.right - b.left,
    h = b.bottom - b.top
  const pixels = surface(w, h),
    ctx = pixels.getContext('2d')
  const view = ctx.createImageData(w, h),
    u = view.data
  const im = src.canvas
  const p = nativeData(im) || im.getContext('2d').getImageData(0, 0, im.width, im.height)
  const f = p.data instanceof Float32Array,
    s = f ? 1 : p.data.BYTES_PER_ELEMENT === 2 ? 65535 : 255
  const raw = depth > 8 ? normalizedOutput(w, h, depth) : null
  const a = p.data
  const map = sampleMap(m, src, { ...b, width: w, height: h })
  if (map) {
    const [xx, yx, xy, yy, x0, y0] = map.coordinates
    const dx = 4 * (xx + yx * im.width),
      dy = 4 * (xy + yy * im.width)
    for (let y = 0, j = 0, row = 4 * (x0 + y0 * im.width); y < h; y++, row += dy) {
      for (let x = 0, i = row; x < w; x++, i += dx) {
        for (let c = 0; c < 4; c++, j++) {
          const v = a[i + c]
          u[j] = 255 * (f && c !== 3 ? gamma(v) : v / s)
          if (raw)
            raw.data[j] =
              depth === 32
                ? f
                  ? v
                  : c === 3
                    ? v / s
                    : linear(v / s)
                : s === 65535
                  ? v
                  : Math.round((65535 * v) / s)
        }
      }
    }
  } else {
    const [columns, rows] = filters(imageBounds(src), b, m, mode)
    // Keep only the horizontally filtered rows reused by the next line.
    let previous = new Map()
    const sums = new Float64Array(w * 4),
      spare = new Float64Array(w * 4)
    for (let y = 0; y < h; y++) {
      const row = rows[y]
      if (!row) continue
      const more = new Map()
      sums.fill(0)
      const future = rows[y + 1]
      const reserve = Math.floor(1048576 / (4 * w))
      for (let r = 0; r < row.coeff.length; r++) {
        const sy = row.index + r,
          mul = row.coeff[r]
        const reuse =
          future && sy >= future.index && sy < future.index + future.coeff.length && more.size < reserve
        let line = previous.get(sy)
        if (!line) {
          line = reuse ? new Float64Array(w * 4) : spare
          for (let x = 0, j = 0; x < w; x++, j += 4) {
            const col = columns[x]
            if (!col) continue
            let R = 0,
              G = 0,
              B = 0,
              A = 0
            for (let k = 0, i = 4 * (sy * im.width + col.index); k < col.coeff.length; k++, i += 4) {
              const a0 = (a[i + 3] / s) * col.coeff[k]
              R += a[i] * a0
              G += a[i + 1] * a0
              B += a[i + 2] * a0
              A += a0
            }
            line[j] = R
            line[j + 1] = G
            line[j + 2] = B
            line[j + 3] = A
          }
        }
        if (reuse) more.set(sy, line)
        for (let i = 0; i < line.length; i++) sums[i] += line[i] * mul
      }
      previous = more
      for (let x = 0, i = 0, j = 4 * y * w; x < w; x++, i += 4, j += 4) {
        const col = columns[x],
          a0 = sums[i + 3]
        if (!col || a0 < 1e-9) continue
        const alpha = clip(a0 * col.coverage * row.coverage)
        for (let c = 0; c < 3; c++) {
          const v = sums[i + c] / (a0 * s)
          const srgb = f ? gamma(v) : clip(v)
          u[j + c] = 255 * srgb
          if (raw) raw.data[j + c] = depth === 32 ? (f ? v : linear(srgb)) : Math.round(65535 * clip(srgb))
        }
        u[j + 3] = 255 * alpha
        if (raw) raw.data[j + 3] = depth === 32 ? alpha : Math.round(65535 * alpha)
      }
    }
  }
  ctx.putImageData(view, 0, 0)
  if (raw) attachData(pixels, raw)
  return { ...b, canvas: pixels }
}
export function transformPixels(src, m, depth, mode, clipBounds) {
  const b = imageBounds(src),
    delta = translatedBy(m)
  const grid = gridTransform(m)
  if (axis(m) || grid) {
    let box
    if (clipBounds) {
      const q = projectPoints(m, boundsQuad(b)),
        X = [q[0], q[2], q[4], q[6]],
        Y = [q[1], q[3], q[5], q[7]]
      box = {
        left: Math.max(clipBounds.left, Math.floor(Math.min(...X) + 1e-7)),
        top: Math.max(clipBounds.top, Math.floor(Math.min(...Y) + 1e-7)),
        right: Math.min(clipBounds.right, Math.ceil(Math.max(...X) - 1e-7)),
        bottom: Math.min(clipBounds.bottom, Math.ceil(Math.max(...Y) - 1e-7)),
      }
      if (box.right <= box.left || box.bottom <= box.top) return null
      dimensions(box.right - box.left, box.bottom - box.top)
    } else box = transformedBounds(b, m)
    if (delta && box.right - box.left === src.canvas.width && box.bottom - box.top === src.canvas.height)
      return { ...box, canvas: src.canvas }
    return rectPixels(src, box, m, mode, depth)
  }
  return projectedPixels(src.canvas, projectPoints(m, boundsQuad(b)), {
    depth,
    interpolation: mode === 'area' ? 'bilinear' : mode,
    clipBounds,
  })
}
export function transformMask(mask, m, depth, mode) {
  const dx = translatedBy(m)
  if (dx)
    return {
      ...mask,
      left: (mask.left || 0) + dx[0],
      top: (mask.top || 0) + dx[1],
      right: (mask.right || 0) + dx[0],
      bottom: (mask.bottom || 0) + dx[1],
    }
  if (!mask.canvas) {
    const [x, y] = projectPoints(m, [mask.left || 0, mask.top || 0])
    return { ...mask, left: Math.round(x), top: Math.round(y), right: Math.round(x), bottom: Math.round(y) }
  }
  const orig = mask.canvas,
    sw = orig.width,
    sh = orig.height
  const bounds = imageBounds(mask),
    b = transformedBounds(bounds, m)
  const max = maxSample(depth),
    data = new (sampleType(depth))(sw * sh)
  const raw = nativeData(orig)
  const a = raw?.data || orig.getContext('2d').getImageData(0, 0, sw, sh).data
  for (let j = 0; j < data.length; j++) data[j] = raw ? a[j * 4] : (a[j * 4] * max) / 255
  const v = scalarTransform({ ...bounds, depth }, data, m, b, ((mask.defaultColor || 0) * max) / 255, mode)
  const w = b.right - b.left,
    h = b.bottom - b.top
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d'),
    view = ctx.createImageData(w, h)
  const p = depth > 8 ? normalizedOutput(w, h, depth) : null
  for (let i = 0, j = 0; i < v.length; i++, j += 4) {
    view.data[j] = view.data[j + 1] = view.data[j + 2] = (v[i] * 255) / max
    view.data[j + 3] = 255
    if (p) {
      p.data[j] = p.data[j + 1] = p.data[j + 2] = v[i]
      p.data[j + 3] = max
    }
  }
  ctx.putImageData(view, 0, 0)
  if (p) attachData(canvas, p)
  return { ...mask, ...b, canvas }
}
