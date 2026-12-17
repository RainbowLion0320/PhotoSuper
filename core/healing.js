import { check, number } from './surface.js'
import { selectionWeight, packedSelection, coverageBytes } from './selection-mask.js'
import { patchTexture } from './patch-texture.js'

export function brushSelection(doc, field, selection) {
  let left = doc.width,
    top = doc.height,
    right = 0,
    bottom = 0
  for (const { x, y, w, h } of field.map.values()) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + w)
    bottom = Math.max(bottom, y + h)
  }
  if (right <= left || bottom <= top) return null
  const width = right - left,
    height = bottom - top
  const mask = new Uint8ClampedArray(width * height)
  for (const { x, y, w, h, opacity } of field.map.values())
    for (let v = 0; v < h; v++)
      for (let u = 0; u < w; u++) {
        const q = (v + y - top) * width + u + x - left
        mask[q] = opacity[v * w + u] * (selection ? selectionWeight(selection, x + u, y + v) : 255)
      }
  return packedSelection(doc, { x: left, y: top, width, height, mask })
}
// Harmonic interpolation of a scalar field, initialized coarse to fine.
// Dirichlet samples are never modified. Missing canvas edges have zero flux.
function smoothExtension(values, known, w, h, passes) {
  if (w * h === 1) return
  const w2 = Math.ceil(w / 2),
    h2 = Math.ceil(h / 2)
  const fixed = new Uint8Array(w2 * h2),
    coarse = new Float32Array(w2 * h2)
  let present = 0
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++)
      if (known[i]) {
        const j = (y >> 1) * w2 + (x >> 1)
        fixed[j]++
        coarse[j] += values[i]
        present++
      }
  if (!present || present === w * h) return
  for (let j = 0; j < coarse.length; j++) if (fixed[j]) coarse[j] /= fixed[j]
  smoothExtension(coarse, fixed, w2, h2, passes)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++)
      if (!known[i]) {
        const x0 = x >> 1,
          y0 = y >> 1,
          x1 = Math.max(0, Math.min(w2 - 1, x0 + (x % 2 ? 1 : -1))),
          y1 = Math.max(0, Math.min(h2 - 1, y0 + (y % 2 ? 1 : -1)))
        values[i] =
          (9 * coarse[y0 * w2 + x0] +
            3 * (coarse[y0 * w2 + x1] + coarse[y1 * w2 + x0]) +
            coarse[y1 * w2 + x1]) /
          16
      }
  const count = w * h > 2000000 ? Math.min(passes, 6) : passes
  for (let p = 0; p < count; p++) {
    let change = 0
    for (let axis = 0; axis < 2; axis++)
      for (let y = 0; y < h; y++) {
        const offset = y * w
        for (let x = (axis + y) & 1; x < w; x += 2) {
          const i = offset + x
          if (known[i]) continue
          const a = values[i]
          const b =
            ((x > 0 ? values[i - 1] : a) +
              (x + 1 < w ? values[i + 1] : a) +
              (y ? values[i - w] : a) +
              (y + 1 < h ? values[i + w] : a)) *
            0.25
          change = Math.max(change, Math.abs(b - a))
          values[i] = b + 0.34 * (b - a)
        }
      }
    if (change < 0.015) break
  }
}
export function guessOffset(doc, box, reader, sourceArea) {
  const { x, y, width: w, height: h, mask } = box
  const origins = [],
    blocked = []
  const step = Math.max(1, Math.ceil(Math.sqrt((w * h) / 350)))
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const i = v * w + u
      if (mask[i]) {
        if (v % step === 0 && u % step === 0) blocked.push([x + u, y + v])
        continue
      }
      if (
        !(
          (u && mask[i - 1]) ||
          (u < w - 1 && mask[i + 1]) ||
          (v && mask[i - w]) ||
          (v < h - 1 && mask[i + w])
        )
      )
        continue
      const p = reader.pixel(x + u, y + v)
      if (p[3] > 0.1) origins.push([x + u, y + v, ...p])
    }
  if (!origins.length || !blocked.length) return null
  const data = origins.filter((_, i) => i % Math.ceil(origins.length / 140) === 0)
  const col = [0, 0, 0, 0]
  const limits = [0, 1, 2].map((k) => {
    const values = data.map((p) => p[k + 2])
    const lo = Math.min(...values),
      hi = Math.max(...values),
      margin = 3 + (hi - lo) * 0.2
    return [lo - margin, hi + margin]
  })
  if (limits.every(([lo, hi]) => hi - lo <= 6)) return null
  function valid(u, v) {
    return (
      u >= 0 &&
      u < doc.width &&
      v >= 0 &&
      v < doc.height &&
      !selectionWeight(box, u, v) &&
      (!sourceArea || selectionWeight(sourceArea, u, v) > 128)
    )
  }
  const limit = Math.min(900, Math.max(32, Math.ceil(Math.sqrt(w * h) * 2.2)))
  let best = Infinity,
    dx = 0,
    dy = 0
  const tried = new Set()
  function tryAt(ox, oy) {
    if (!ox && !oy) return
    const key = (oy + 2000) * 4000 + ox
    if (tried.has(key)) return
    tried.add(key)
    for (const p of blocked) if (!valid(p[0] + ox, p[1] + oy)) return
    let sum = 0
    for (const [xx, yy, r, g, b] of data) {
      if (!valid(xx + ox, yy + oy)) return
      reader.pixel(xx + ox, yy + oy, col)
      if (col[3] < 0.02) return
      sum += Math.abs(r - col[0]) + Math.abs(g - col[1]) + Math.abs(b - col[2])
      if (sum > best * data.length) return
    }
    // Matching the rim alone can transplant an unrelated object that
    // happens to have exactly the same background. Penalize outliers in
    // the interior as well. Flat surrounding regions are particularly sensitive.
    let outlier = 0,
      energy = 0
    for (const [xx, yy] of blocked) {
      reader.pixel(xx + ox, yy + oy, col)
      if (col[3] < 0.02) return
      for (let k = 0; k < 3; k++) {
        const [lo, hi] = limits[k]
        const error = Math.max(lo - col[k], col[k] - hi, 0)
        energy += error
        outlier = Math.max(error, outlier)
      }
    }
    const score = sum / data.length + 0.15 * outlier + energy / blocked.length + 0.025 * Math.hypot(ox, oy)
    if (score < best) {
      best = score
      dx = ox
      dy = oy
    }
  }
  const jump = Math.max(1, Math.ceil(limit / 20))
  for (let r = jump; r <= limit + jump; r += jump)
    for (let i = -r; i <= r; i += jump) {
      tryAt(i, -r)
      tryAt(i, r)
      tryAt(r, i)
      tryAt(-r, i)
    }
  for (let r = jump; r > 1; ) {
    const x0 = dx,
      y0 = dy
    r = Math.ceil(r / 2)
    for (let u = -2; u <= 2; u++) for (let v = -2; v <= 2; v++) tryAt(x0 + u * r, y0 + v * r)
  }
  return isFinite(best) ? [dx, dy] : null
}
export function repairField(doc, selection, reader, options = {}, clone = null) {
  check(selection, '请先指定修复区域')
  const margin = 3,
    x = Math.max(0, selection.x - margin),
    y = Math.max(0, selection.y - margin)
  const w = Math.min(doc.width, selection.x + selection.width + margin) - x,
    h = Math.min(doc.height, selection.y + selection.height + margin) - y
  const n = w * h
  check(n > 0 && n <= 16000000, '修复区域过大，请缩小选区或分区处理')
  const box = { x, y, width: w, height: h }
  const mask = (box.mask = coverageBytes(selection, box))
  const fixed = new Uint8Array(n)
  const pixels = new Uint8ClampedArray(n * 4),
    side = [0, 0, 0, 0],
    c = [0, 0, 0, 0]
  const diffusion = number(options.diffusion ?? 4, 1, 7, true)
  let offset,
    missing = 0
  if (
    !clone &&
    !options.donor &&
    !options.rotationRange &&
    !options.mirror &&
    !options.scale &&
    w * h <= 2600 &&
    options.kind !== 'remove' &&
    options.method !== 'texture' &&
    options.method !== 'smooth'
  ) {
    offset = guessOffset(doc, box, reader, options.sourceArea)
    if (offset) clone = (xx, yy, p) => reader.pixel(xx + offset[0], yy + offset[1], p)
  }
  // Correct the low-frequency cast of a sampled patch by extending the
  // destination minus source difference from the entire boundary.
  const fields = Array.from({ length: 3 }, () => new Float32Array(n))
  let known = 0
  for (let v = 0, i = 0; v < h; v++)
    for (let u = 0; u < w; u++, i++) {
      const xx = x + u,
        yy = y + v
      reader.pixel(xx, yy, side)
      if (clone) {
        clone(xx, yy, c)
        if (
          offset &&
          (selectionWeight(box, xx + offset[0], yy + offset[1]) ||
            (options.sourceArea &&
              selectionWeight(options.sourceArea, xx + offset[0], yy + offset[1]) <= 128))
        )
          c[3] = 0
        if (mask[i] && c[3] < 0.01) missing++
      }
      if (!mask[i] && side[3] > 0.02 && (!clone || c[3] > 0.02)) {
        fixed[i] = 1
        known++
        for (let k = 0; k < 3; k++) fields[k][i] = side[k] - (clone ? c[k] : 0)
      }
      const j = i * 4
      if (clone) {
        pixels[j] = c[0]
        pixels[j + 1] = c[1]
        pixels[j + 2] = c[2]
        pixels[j + 3] = 255 * c[3]
      } else pixels[j + 3] = 255
    }
  if (offset && missing) return repairField(doc, selection, reader, { ...options, method: 'texture' })
  check(
    known || clone || options.sourceArea || options.donor,
    '修复区域周围没有可用像素，请缩小范围或指定取样区域',
  )
  const adjust = clone ? number(options.colorAdapt ?? 1, 0, 1) : 1
  // A moved selection often includes a thin rim of its old background.
  // Estimate that background from the source boundary and match it fully,
  // leaving high-contrast foreground pixels at the requested adaptation.
  let affinity
  if (clone && known && options.moving && adjust > 0 && adjust < 1) {
    affinity = new Float32Array(n)
    const low = new Float32Array(n)
    const falloff = 6 + (1 - (options.structure ?? 0.65)) * 26
    for (let k = 0; k < 3; k++) {
      for (let i = 0, j = k; i < n; i++, j += 4) low[i] = fixed[i] ? pixels[j] : 0
      smoothExtension(low, fixed, w, h, 10)
      for (let i = 0, j = k; i < n; i++, j += 4) affinity[i] += (pixels[j] - low[i]) ** 2
    }
    for (let i = 0; i < n; i++)
      affinity[i] = adjust + (1 - adjust) * Math.exp(-affinity[i] / (2 * falloff * falloff))
  }
  for (let k = 0; k < 3; k++) {
    const plane = fields[k]
    if (!adjust) continue
    if (known) smoothExtension(plane, fixed, w, h, 8 + diffusion * 4)
    for (let i = 0, j = k; i < n; i++, j += 4) pixels[j] += (affinity?.[i] ?? adjust) * plane[i]
  }
  if (!clone && options.method !== 'smooth')
    patchTexture(doc, box, options.donor || reader, pixels, known ? options : { ...options, colorAdapt: 0 })
  const sample = (xx, yy, p) => {
    const j = ((yy - y) * w + xx - x) * 4
    if (xx < x || xx >= x + w || yy < y || yy >= y + h) {
      p[3] = 0
      return p
    }
    p[0] = pixels[j]
    p[1] = pixels[j + 1]
    p[2] = pixels[j + 2]
    p[3] = pixels[j + 3] / 255
    return p
  }
  return { ...box, pixels, sample, offset }
}
