// The detection raster is independent of the edit raster. Coordinates
// returned to geometry are in the original layer's pixel-edge convention.
import { surface, check } from './surface.js'

export function alignmentImage(canvas, maxSide = 1280) {
  const width = canvas.width,
    height = canvas.height
  check(width > 0 && height > 0, '自动对齐需要可见的图层像素')
  const k = Math.min(1, maxSide / Math.max(width, height))
  const w = Math.max(1, Math.round(width * k)),
    h = Math.max(1, Math.round(height * k))
  let src = canvas
  if (k < 1) {
    src = surface(w, h)
    const ctx = src.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, w, h)
  }
  const data = src.getContext('2d').getImageData(0, 0, w, h).data
  const gray = new Float32Array(w * h)
  let mask
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    if (data[p + 3] < 16) {
      if (!mask) mask = new Uint8Array(w * h)
      mask[i] = 1
    }
    gray[i] = data[p] * 0.25 + data[p + 1] * 0.625 + data[p + 2] * 0.125
  }
  return { w, h, width, height, gray, mask }
}

function soften(a, w, h) {
  const b = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) {
    const x = i % w
    b[i] = (a[i] * 2 + a[x === 0 ? i : i - 1] + a[x + 1 === w ? i : i + 1]) * 0.25
  }
  const c = new Float32Array(a.length)
  for (let i = 0; i < c.length; i++)
    c[i] = (b[i] * 2 + b[i < w ? i : i - w] + b[i + w >= c.length ? i : i + w]) * 0.25
  return c
}
export function coarseImage(src, factor = 2, blurred = soften(src.gray, src.w, src.h)) {
  const w = Math.max(1, Math.round(src.w / factor)),
    h = Math.max(1, Math.round(src.h / factor))
  const gray = new Float32Array(w * h),
    mask = src.mask && new Uint8Array(w * h)
  const dx = src.w / w,
    dy = src.h / h
  for (let y = 0, p = 0; y < h; y++) {
    const Y = (y + 0.5) * dy - 0.5,
      j = Math.floor(Y),
      fy = Y - j,
      off = j * src.w,
      next = Math.min(j + 1, src.h - 1) * src.w
    for (let x = 0; x < w; x++, p++) {
      const X = (x + 0.5) * dx - 0.5,
        i = Math.floor(X),
        fx = X - i,
        r = Math.min(i + 1, src.w - 1)
      gray[p] =
        (blurred[off + i] * (1 - fx) + blurred[off + r] * fx) * (1 - fy) +
        (blurred[next + i] * (1 - fx) + blurred[next + r] * fx) * fy
      if (mask) mask[p] = src.mask[Math.round(Y) * src.w + Math.round(X)]
    }
  }
  return { width: src.width, height: src.height, w, h, gray, mask }
}

// Rank corners by the harmonic mean of the two structure tensor eigenvalues.
// A separable kernel keeps the cost proportional to the proxy pixel count.
function gradients(image) {
  const { w, h, gray, mask } = image,
    n = w * h
  const smooth = soften(gray, w, h)
  const gx = new Float32Array(n),
    gy = new Float32Array(n)
  for (let i = w + 1; i < n - w - 1; i++) {
    if (mask && (mask[i] || mask[i + 1] || mask[i - 1] || mask[i + w] || mask[i - w])) continue
    gx[i] = smooth[i + 1] - smooth[i - 1]
    gy[i] = smooth[i + w] - smooth[i - w]
  }
  const xx = new Float32Array(n),
    yy = new Float32Array(n),
    xy = new Float32Array(n)
  for (let i = w; i < n - w; i++) {
    const x = gx[i],
      y = gy[i]
    xx[i] = 2 * x * x + gx[i - 1] * gx[i - 1] + gx[i + 1] * gx[i + 1]
    yy[i] = 2 * y * y + gy[i - 1] * gy[i - 1] + gy[i + 1] * gy[i + 1]
    xy[i] = 2 * x * y + gx[i - 1] * gy[i - 1] + gx[i + 1] * gy[i + 1]
  }
  const score = new Float32Array(n)
  for (let i = 2 * w; i < n - 2 * w; i++) {
    const a = xx[i - w] + xx[i + w] + 2 * xx[i],
      b = yy[i - w] + yy[i + w] + 2 * yy[i],
      c = xy[i - w] + xy[i + w] + 2 * xy[i]
    score[i] = (a * b - c * c) / (a + b + 1e-3)
  }
  return { gx, gy, score, smooth }
}
function direction(row, x, y) {
  const { w, gx, gy } = row
  const hist = new Float32Array(24)
  for (let j = -7; j <= 7; j++)
    for (let i = -7; i <= 7; i++) {
      const r = i * i + j * j
      if (r > 50 || x + i < 1 || y + j < 1 || x + i >= w - 1 || y + j >= row.h - 1) continue
      const p = (y + j) * w + x + i,
        a = gx[p],
        b = gy[p]
      const bin = Math.round(Math.atan2(b, a) * (12 / Math.PI))
      hist[(bin + 24) % 24] += Math.sqrt(a * a + b * b) * Math.exp(-r / 21)
    }
  for (let k = 0; k < 2; k++) {
    let left = hist[23],
      start = hist[0]
    for (let i = 0; i < 24; i++) {
      const t = hist[i]
      hist[i] = 0.25 * (left + 2 * t + (i === 23 ? start : hist[i + 1]))
      left = t
    }
  }
  const peak = Math.max(...hist)
  const angles = []
  for (let i = 0; i < 24; i++) {
    const l = hist[(i + 23) % 24],
      r = hist[(i + 1) % 24],
      c = hist[i]
    if (c > l && c >= r && c >= peak * 0.84)
      angles.push({ c, theta: ((i + (0.5 * (l - r)) / (l + r - 2 * c)) * Math.PI) / 12 })
  }
  return angles
    .sort((a, b) => b.c - a.c)
    .slice(0, 2)
    .map((a) => a.theta)
}
// Accumulate local gradient orientation distributions in a rotated frame.
// Interpolate over position and angle, then square-root the L1 weights.
function describe(row, key, theta) {
  const { w, h, gx, gy } = row,
    { x, y } = key
  const co = Math.cos(theta) / 5,
    si = Math.sin(theta) / 5
  const bins = new Float32Array(128)
  const x0 = Math.max(1, Math.ceil(x - 17)),
    x1 = Math.min(w - 2, Math.floor(x + 17))
  const y0 = Math.max(1, Math.ceil(y - 17)),
    y1 = Math.min(h - 2, Math.floor(y + 17))
  for (let j = y0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const u = (i - x) * co + (j - y) * si + 1.5,
        v = (j - y) * co - (i - x) * si + 1.5
      if (u <= -1 || u >= 4 || v <= -1 || v >= 4) continue
      const p = w * j + i,
        a = gx[p],
        b = gy[p]
      if (a === 0 && b === 0) continue
      const bin = (Math.atan2(b, a) - theta) * (4 / Math.PI)
      const f = Math.floor(bin),
        t = bin - f
      const mag = Math.sqrt(a * a + b * b) * Math.exp(-((i - x) * (i - x) + (j - y) * (j - y)) * 0.005)
      const xi = Math.floor(u),
        yi = Math.floor(v)
      for (let yy = yi; yy <= yi + 1; yy++)
        if (yy >= 0 && yy < 4) {
          const r = mag * (1 - Math.abs(v - yy))
          for (let xx = xi; xx <= xi + 1; xx++)
            if (xx >= 0 && xx < 4) {
              const q = (yy * 4 + xx) * 8,
                z = r * (1 - Math.abs(u - xx))
              bins[q + (f & 7)] += z * (1 - t)
              bins[q + ((f + 1) & 7)] += z * t
            }
        }
    }
  let norm = 0
  for (let i = 0; i < 128; i++) norm += bins[i] * bins[i]
  if (norm < 1) return
  const limit = Math.sqrt(norm) * 0.23
  let sum = 0
  for (let j = 0; j < 128; j++) sum += bins[j] = Math.min(limit, bins[j])
  const code = new Uint8Array(128)
  // Put the central cells first so dissimilar candidates terminate sooner.
  const order = [5, 6, 9, 10, 1, 14, 7, 8, 4, 11, 2, 13, 0, 15, 3, 12]
  for (let k = 0; k < 16; k++)
    for (let i = 0; i < 8; i++) {
      code[8 * k + i] = Math.min(255, Math.round(512 * Math.sqrt(bins[order[k] * 8 + i] / sum)))
    }
  return code
}
function offset(a, b, c) {
  const d = 2 * b - a - c
  return d > 0 ? (0.5 * (c - a)) / d : 0
}

export function imageFeatures(image, limit = 1050) {
  const all = []
  for (let src = image, level = 0; Math.min(src.w, src.h) >= 24 && level < 9; level++) {
    const { w, h } = src,
      grad = gradients(src)
    const { gx, gy, score } = grad
    const list = []
    const margin = Math.min(w, h) < 40 ? 5 : 8
    const sx = image.width / w,
      sy = image.height / h
    for (let y = margin; y < h - margin; y++)
      for (let x = margin, i = y * w + x; x < w - margin; x++, i++) {
        const a = score[i]
        if (
          a < 36 ||
          a <= score[i - 1] ||
          a < score[i + 1] ||
          a <= score[i - w] ||
          a < score[i + w] ||
          a <= score[i - w - 1] ||
          a < score[i + w - 1] ||
          a <= score[i - w + 1] ||
          a < score[i + w + 1]
        )
          continue
        const X = x + offset(score[i - 1], a, score[i + 1]),
          Y = y + offset(score[i - w], a, score[i + w])
        list.push({
          x: X,
          y: Y,
          col: x,
          row: y,
          ax: (X + 0.5) * sx,
          ay: (Y + 0.5) * sy,
          strength: a,
          size: Math.sqrt(sx * sy),
        })
      }
    list.sort((a, b) => b.strength - a.strength)
    const per = Math.max(40, Math.round(limit * 0.42 * Math.pow(0.67, level)))
    const bins = new Uint8Array(48),
      each = Math.max(2, Math.ceil(per / 18))
    const blocked = new Uint8Array(w * h)
    let k = 0
    for (const key of list) {
      const { col: x, row: y } = key
      const cell = Math.floor((y * 6) / h) * 8 + Math.floor((x * 8) / w)
      if (bins[cell] >= each || blocked[y * w + x]) continue
      bins[cell]++
      for (let j = y - 4; j <= y + 4; j++) blocked.fill(1, j * w + x - 4, j * w + x + 5)
      const row = { w, h, gx, gy }
      for (const angle of direction(row, x, y)) {
        const code = describe(row, key, angle)
        if (code)
          all.push({
            x: key.ax,
            y: key.ay,
            angle,
            size: key.size,
            code,
            quality: key.strength,
            key: all.length,
          })
      }
      if (++k >= per) break
    }
    src = coarseImage(src, Math.SQRT2, grad.smooth)
  }
  return all
}

// Find a mutual nearest neighbour and its nearest distinct alternative.
// An extra orientation assigned to one corner is not a competing match.
function nearest(keys) {
  return keys.map(() => ({ index: -1, first: 190000, second: 190000 }))
}
function update(best, list, index, d) {
  if (d >= best.second) return
  const same =
    best.index >= 0 &&
    Math.abs(list[best.index].x - list[index].x) + Math.abs(list[best.index].y - list[index].y) <
      1.8 * list[index].size
  if (d < best.first) {
    if (!same) best.second = best.first
    best.first = d
    best.index = index
  } else if (!same) best.second = d
}
export function featurePairs(a, b, ratio = 0.84) {
  const lhs = nearest(a),
    rhs = nearest(b)
  for (let i = 0; i < a.length; i++) {
    const p = a[i],
      x = p.code,
      best = lhs[i]
    for (let j = 0; j < b.length; j++) {
      const q = b[j]
      if (q.size > p.size * 5 || p.size > q.size * 5) continue
      const y = q.code,
        limit = Math.max(best.second, rhs[j].second)
      let d = 0
      for (let k = 0; k < 128 && d < limit; k += 8) {
        const a0 = x[k] - y[k],
          a1 = x[k + 1] - y[k + 1],
          a2 = x[k + 2] - y[k + 2],
          a3 = x[k + 3] - y[k + 3]
        const a4 = x[k + 4] - y[k + 4],
          a5 = x[k + 5] - y[k + 5],
          a6 = x[k + 6] - y[k + 6],
          a7 = x[k + 7] - y[k + 7]
        d += a0 * a0 + a1 * a1 + a2 * a2 + a3 * a3 + a4 * a4 + a5 * a5 + a6 * a6 + a7 * a7
      }
      if (d >= limit) continue
      update(best, b, j, d)
      update(rhs[j], a, i, d)
    }
  }
  const matches = []
  for (let i = 0; i < a.length; i++) {
    const { first, second, index: j } = lhs[i]
    if (j < 0 || rhs[j].index !== i || first > 119000 || !second || !rhs[j].second) continue
    const q = Math.sqrt(first / Math.max(second, rhs[j].second))
    if (q > ratio) continue
    const l = a[i],
      r = b[j]
    matches.push({
      x: l.x,
      y: l.y,
      u: r.x,
      v: r.y,
      scale: l.size,
      magnification: r.size / l.size,
      delta: r.angle - l.angle,
      score: q + first / 745000,
    })
  }
  matches.sort((a, b) => a.score - b.score)
  const result = []
  for (const p of matches) {
    const eps = Math.max(2, p.scale * 1.5)
    if (
      result.some(
        (q) =>
          Math.abs(p.x - q.x) + Math.abs(p.y - q.y) < eps ||
          Math.abs(p.u - q.u) + Math.abs(p.v - q.v) < eps * p.magnification,
      )
    )
      continue
    result.push(p)
  }
  return result
}

// Foreshortening from an oblique viewpoint can move a corner outside
// the isotropic scale pyramid. Simulate a steeper view along one axis.
export function tiltedImage(src, vertical, factor = 2.35) {
  const w = vertical ? src.w : Math.max(1, Math.round(src.w / factor))
  const h = vertical ? Math.max(1, Math.round(src.h / factor)) : src.h
  const gray = new Float32Array(w * h)
  const mask = src.mask && new Uint8Array(w * h)
  const step = vertical ? src.w : 1
  const k = vertical ? src.h / h : src.w / w
  const last = (vertical ? src.h : src.w) - 1
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      const mid = ((vertical ? y : x) + 0.5) * k - 0.5
      const first = Math.max(0, Math.ceil(mid - k)),
        end = Math.min(last, Math.floor(mid + k))
      const offset = vertical ? x : y * src.w
      let s = 0,
        total = 0
      for (let j = first; j <= end; j++) {
        const a = k - Math.abs(mid - j)
        s += a * src.gray[offset + step * j]
        total += a
      }
      gray[p] = s / total
      if (mask) mask[p] = src.mask[offset + Math.round(mid) * step]
    }
  return { width: src.width, height: src.height, w, h, gray, mask }
}
