// Content-aware resizing. The optimizer only builds inverse coordinate maps.
// Native pixel values are read once from the original at application time.
// Keep this file independent of DOM, canvas, PSD decoders and Node for workers.
const clamp = (v, l, h) => Math.max(l, Math.min(h, v))
const qualityLimits = {
  draft: [320, 4_000_000],
  normal: [800, 23_000_000],
  precise: [1800, 95_000_000],
}
export const scaleQualities = Object.keys(qualityLimits)
export const scaleOrders = ['auto', 'width', 'height']

// Map output pixel centers to source centers. Unit slopes between neighboring
// samples preserve the original size in regions that were not carved.
export function sampleAxis(map, x, y) {
  const { input, output, span, rows, cols, points, extent } = map
  if (!points) return ((x + 0.5) * input) / output - 0.5
  const u = ((x + 0.5) * cols) / output - 0.5,
    v = ((y + 0.5) * rows) / span - 0.5
  const x0 = clamp(Math.floor(u), 0, cols - 1),
    x1 = Math.min(cols - 1, x0 + 1)
  const y0 = clamp(Math.floor(v), 0, rows - 1),
    y1 = Math.min(rows - 1, y0 + 1)
  const t = clamp(u - x0, 0, 1),
    s = clamp(v - y0, 0, 1)
  const a = y0 * cols,
    b = y1 * cols
  const l = points[a + x0] * (1 - t) + points[a + x1] * t
  const r = points[b + x0] * (1 - t) + points[b + x1] * t
  const extend = u - clamp(u, 0, cols - 1)
  const normal = ((l + (r - l) * s + extend + 0.5) * input) / extent - 0.5
  if (!map.fixed) return normal
  const index = clamp(Math.round(v), 0, rows - 1) * cols + clamp(Math.round(u), 0, cols - 1)
  const k = map.fixed[index]
  if (!k) return normal
  // Inside a manually protected area, lock the displacement to full source
  // pixels. A coarse analysis grid would otherwise blur a high contrast logo.
  const shift = Math.round(((points[index] - (index % cols)) * input) / extent)
  return normal + ((x + shift - normal) * k) / 255
}
export function sampleSeams(plan, x, y, out) {
  if (plan.verticalFirst) {
    out[1] = sampleAxis(plan.y, y, x)
    out[0] = sampleAxis(plan.x, x, out[1])
  } else {
    out[0] = sampleAxis(plan.x, x, y)
    out[1] = sampleAxis(plan.y, y, out[0])
  }
  return out
}

function skinAffinity(r, g, b) {
  // Soft chroma ellipse. Treat it as a preference, not an object detector.
  const cb = -0.169 * r - 0.331 * g + 0.5 * b
  const cr = 0.5 * r - 0.419 * g - 0.081 * b
  const dc = (cb + 19) / 17,
    dr = (cr - 26) / 22
  return Math.max(0, 1 - dc * dc - dr * dr - 0.6 * dc * dr) * clamp((r - 20) / 45, 0, 1)
}

function sampleImage(src, axis, prior, n, rows, skin) {
  const { width: w, height: h, data, protect, remove } = src
  const span = prior?.output ?? (axis ? h : w),
    length = axis ? w : h
  const stepX = length / n,
    stepY = span / rows
  const sx = clamp(Math.ceil(stepX), 1, 5),
    sy = clamp(Math.ceil(stepY), 1, 5)
  const classes = new Uint16Array(n * rows),
    counts = new Uint32Array(4096)
  let peak = 1
  const count = n * rows,
    light = new Float32Array(count),
    chroma = new Float32Array(count),
    alpha = new Float32Array(count),
    bias = new Float32Array(count)
  for (let y = 0, i = 0; y < rows; y++)
    for (let x = 0; x < n; x++, i++) {
      let R = 0,
        G = 0,
        B = 0,
        A = 0,
        keep = 0,
        drop = 0
      for (let j = 0; j < sy; j++)
        for (let k = 0; k < sx; k++) {
          const col = (x + (k + 0.5) / sx) * stepX - 0.5,
            row = (y + (j + 0.5) / sy) * stepY - 0.5
          const u = prior ? sampleAxis(prior, row, col) : row
          const xp = clamp(Math.round(axis ? col : u), 0, w - 1)
          const yp = clamp(Math.round(axis ? u : col), 0, h - 1)
          const a = yp * w + xp,
            q = a * 4
          const t = data[q + 3] / 255
          R += data[q] * t
          G += data[q + 1] * t
          B += data[q + 2] * t
          A += t
          if (protect) keep = Math.max(keep, protect[a] / 255)
          if (remove) drop = Math.max(drop, remove[a] / 255)
        }
      const inv = 1 / (sx * sy),
        r = R * inv,
        g = G * inv,
        b = B * inv
      light[i] = 0.299 * r + 0.587 * g + 0.114 * b
      chroma[i] = (r - b) * 0.28 + (g - b) * 0.12
      alpha[i] = A * inv * 230
      // Flat interiors of colorful subjects have no edge gradient. A global
      // color histogram makes common background colors less costly to remove.
      const bin = ((r >> 4) << 8) + ((g >> 4) << 4) + (b >> 4)
      classes[i] = bin
      peak = Math.max(peak, ++counts[bin])
      bias[i] = keep > 0 ? 1e6 * keep : drop > 0 ? -100000 * drop : skin ? 2000 * skinAffinity(r, g, b) : 0
    }
  const rare = new Float32Array(4096)
  for (let i = 0; i < 4096; i++) rare[i] = Math.min(82, 26 * Math.log((peak + 1) / (counts[i] + 1)))
  for (let i = 0; i < count; i++) bias[i] += (rare[classes[i]] * alpha[i]) / 230
  return { light, chroma, alpha, bias }
}

function seamAxis(src, vertical, output, previous, o) {
  const input = vertical ? src.width : src.height,
    span = previous?.output ?? (vertical ? src.height : src.width)
  const simple = { input, output, span, count: 0, protectedHits: 0 }
  const mix = o.amount ?? 1
  if (input === output || input <= 1 || !mix) return simple
  const [limit, budget] = qualityLimits[o.quality ?? 'normal']
  const changed = (output - input) * mix
  const steps = Math.max(1, Math.min(Math.abs(changed), input * 0.45 + (changed < 0 ? input * 0.55 : 0)))
  const scale = Math.min(1, limit / Math.max(input, span), Math.cbrt(budget / (input * span * steps)))
  const n = Math.min(input, Math.max(2, Math.round(input * scale)))
  const rows = Math.max(1, Math.round(span * scale))
  const cols = Math.min(n * 4, Math.max(1, Math.round((n * (input + changed)) / input)))
  const delta = cols - n
  if (!delta) return simple
  const expanding = delta > 0
  let count = expanding ? Math.min(delta, Math.max(1, Math.floor(n * 0.45))) : -delta
  const { light, chroma, alpha, bias } = sampleImage(src, vertical, previous, n, rows, o.skin)
  // Insertion can reuse a safe path several times. Capping the number of
  // distinct paths avoids crossing a logo when extending a narrow border.
  if (expanding && src.protect) {
    for (let y = 0; y < rows; y++) {
      let free = 0
      for (let x = 0; x < n; x++) if (bias[y * n + x] < 3900) free++
      count = Math.min(count, Math.max(1, free))
    }
  }
  const rigidity = o.rigidity ?? 0.2
  const penalty = rigidity >= 1 ? Infinity : (rigidity * 48) / (1 - rigidity)
  const index = Int32Array.from({ length: n * rows }, (_, i) => i)
  const seam = new Int8Array(n * rows)
  const added = expanding ? new Uint16Array(n * rows) : null
  const preference = new Float32Array(n * rows)
  let cost = new Float64Array(n),
    prior = new Float64Array(n)
  let protectedHits = 0
  const diff = (u, v) =>
    Math.abs(light[u] - light[v]) + Math.abs(chroma[u] - chroma[v]) + Math.abs(alpha[u] - alpha[v])
  for (let step = 0; step < count; step++) {
    const length = n - step
    for (let row = 0; row < rows; row++) {
      const start = row * n,
        stop = start + length
      for (let j = start, x = 0; j < stop; j++, x++) {
        const center = index[j],
          left = index[j === start ? j : j - 1],
          right = index[j + 1 === stop ? j : j + 1]
        const up = index[row ? j - n : j],
          down = index[row + 1 === rows ? j : j + n]
        // Forward energy considers the edge that removing this pixel creates.
        // Adjacent seams may follow an edge but should not cross its subject.
        const join = diff(left, right)
        const gradient = (diff(center, left) + diff(center, right)) * 0.45 + diff(up, down) * 0.35
        let best = 0,
          direction = 0
        if (row) {
          best = prior[x]
          if (x) {
            const q = prior[x - 1] + penalty + diff(up, left)
            if (q < best) {
              best = q
              direction = -1
            }
          }
          if (x + 1 < length) {
            const q = prior[x + 1] + penalty + diff(up, right)
            if (q < best) {
              best = q
              direction = 1
            }
          }
        }
        const edge = x === 0 || x === length - 1 ? 3 : 0
        cost[x] = best + join + gradient + edge + preference[center] + bias[center] + alpha[center] * 0.002
        seam[j] = direction
      }
      const swap = prior
      prior = cost
      cost = swap
    }
    // Alternating tie breaks and repulsion distribute paths in flat areas.
    const seed = Math.floor(((step * 0.61803398875 + 0.5) % 1) * length)
    let x = seed
    for (let j = 0; j < length; j++) if (prior[j] < prior[x]) x = j
    const insert = expanding
      ? Math.floor(((step + 1) * delta) / count) - Math.floor((step * delta) / count)
      : 0
    for (let row = rows - 1; row >= 0; row--) {
      const j = row * n + x,
        p = index[j],
        dx = seam[j]
      if (bias[p] >= 3900) protectedHits++
      if (added) added[p] = insert
      for (let k = 1; k <= 3; k++) {
        const repel = (4 - k) * 1.75
        if (x >= k) preference[index[j - k]] += repel
        if (x + k < length) preference[index[j + k]] += repel
      }
      index.copyWithin(j, j + 1, row * n + length)
      x += dx
    }
  }
  const points = new Float32Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    const start = y * n
    if (!added) {
      for (let x = 0; x < cols; x++) points[y * cols + x] = index[start + x] - start
    } else {
      let i = cols * y
      for (let x = 0; x < n; x++) {
        points[i++] = x
        const k = added[start + x]
        for (let j = 1; j <= k; j++) points[i++] = Math.min(n - 1, x + j / (k + 1))
      }
    }
  }
  let fixed
  if (src.protect && !protectedHits && mix === 1 && cols < n * 4) {
    fixed = new Uint8ClampedArray(points.length)
    for (let y = 0, j = 0; y < rows; y++)
      for (let x = 0; x < cols; x++, j++) {
        const cost = bias[y * n + Math.round(points[j])]
        if (cost >= 3900) fixed[j] = (cost * 255) / 1e6
      }
  }
  return {
    ...simple,
    axis: vertical ? 'width' : 'height',
    points,
    rows,
    cols,
    extent: n,
    count,
    protectedHits,
    fixed,
  }
}

export function carve(src, o) {
  const dw = o.width ?? src.width,
    dh = o.height ?? src.height
  const verticalFirst = o.order === 'width' || (o.order !== 'height' && dw / src.width <= dh / src.height)
  let x, y
  if (verticalFirst) {
    x = seamAxis(src, true, dw, null, o)
    y = seamAxis(src, false, dh, x, o)
  } else {
    y = seamAxis(src, false, dh, null, o)
    x = seamAxis(src, true, dw, y, o)
  }
  return { x, y, verticalFirst, protectedHits: x.protectedHits + y.protectedHits }
}
