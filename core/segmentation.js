// Local object/brush selection. Fit color mixtures to foreground and
// background samples, then find an s-t cut penalizing boundaries across
// similar neighbors. Upsample with the full-resolution image as guide.
import { check, number } from './surface.js'
import { edgeAware } from './selection-refine.js'
import { packedSelection, rectangleSelection, selectionWeight, coverageBytes } from './selection-mask.js'
import { shapeSelection } from './selection-shape.js'
import { connected } from './selection-color.js'

const clip = (x, a, b) => Math.max(a, Math.min(b, x))
export function cutNetwork(count) {
  const source = count,
    sink = count + 1,
    size = count + 2,
    edges = count * 6 + 8
  const first = new Int32Array(size).fill(-1),
    next = new Int32Array(edges),
    target = new Int32Array(edges),
    capacity = new Int32Array(edges)
  let edge = 0
  function arc(u, v, n) {
    next[edge] = first[u]
    first[u] = edge
    target[edge] = v
    capacity[edge] = n
    edge++
  }
  function connection(u, v, value) {
    const n = Math.max(1, Math.round(value * 128))
    arc(u, v, n)
    arc(v, u, n)
  }
  function bias(i, value) {
    const n = Math.round(128 * Math.abs(value))
    if (value > 0) {
      arc(source, i, n)
      arc(i, source, 0)
    } else {
      arc(i, sink, n)
      arc(sink, i, 0)
    }
  }
  // Blocking flow with a nonrecursive path stack. Sparse and very narrow
  // selections can form augmenting paths longer than the JS call stack.
  function solve() {
    const level = new Int32Array(size),
      queue = new Int32Array(size),
      current = new Int32Array(size),
      path = new Int32Array(size)
    function levels() {
      level.fill(-1)
      let high = 1
      queue[0] = source
      level[source] = 0
      for (let i = 0; i < high; i++) {
        const u = queue[i]
        if (level[sink] >= 0 && level[u] >= level[sink]) break
        for (let j = first[u]; j >= 0; j = next[j]) {
          const v = target[j]
          if (level[v] === -1 && capacity[j] > 0) {
            queue[high++] = v
            level[v] = level[u] + 1
          }
        }
      }
      return level[sink] >= 0
    }
    while (levels()) {
      current.set(first)
      let u = source,
        k = 0
      while (true) {
        if (u === sink) {
          let amount = Infinity,
            stop = 0
          for (let i = 0; i < k; i++)
            if (capacity[path[i]] < amount) {
              amount = capacity[path[i]]
              stop = i
            }
          for (let i = 0; i < k; i++) {
            capacity[path[i]] -= amount
            capacity[path[i] ^ 1] += amount
          }
          k = stop
          u = target[path[k] ^ 1]
          continue
        }
        let j = current[u]
        while (j !== -1 && (!capacity[j] || level[target[j]] !== level[u] + 1)) j = next[j]
        current[u] = j
        if (j !== -1) {
          path[k++] = j
          u = target[j]
          continue
        }
        level[u] = -1
        if (!k) break
        u = target[path[--k] ^ 1]
      }
    }
    const out = new Uint8ClampedArray(count)
    for (let i = 0; i < count; i++) if (level[i] >= 0) out[i] = 255
    return out
  }
  return { bias, connection, solve }
}
const diff = (a, i, j) =>
  (a[i] - a[j]) ** 2 + (a[i + 1] - a[j + 1]) ** 2 + (a[i + 2] - a[j + 2]) ** 2 + (a[i + 3] - a[j + 3]) ** 2
function appearance(colors, pixels) {
  const count = pixels.length
  check(count > 0, '前景或背景样本不足，请缩小范围或移动取样位置')
  const step = Math.max(1, Math.ceil(count / 14000))
  const clusters = []
  const make = (i) => ({ r: colors[i], g: colors[i + 1], b: colors[i + 2] })
  const dist = (m, i) => (m.r - colors[i]) ** 2 + (m.g - colors[i + 1]) ** 2 + (m.b - colors[i + 2]) ** 2
  clusters.push(make(pixels[(count / 2) | 0] * 4))
  while (clusters.length < 6) {
    let far = 0,
      best = -1
    for (let i = 0; i < count; i += step) {
      const p = pixels[i] * 4
      let d = Infinity
      for (const m of clusters) d = Math.min(d, dist(m, p))
      if (d > far) {
        best = p
        far = d
      }
    }
    if (far < 160) break
    clusters.push(make(best))
  }
  for (let iter = 0; iter < 5; iter++) {
    for (const m of clusters) m.n = m.sr = m.sg = m.sb = m.qr = m.qg = m.qb = 0
    for (let i = 0; i < count; i += step) {
      const p = pixels[i] * 4
      let d = Infinity,
        best
      for (const m of clusters) {
        const value = dist(m, p)
        if (value < d) {
          d = value
          best = m
        }
      }
      const r = colors[p],
        g = colors[p + 1],
        b = colors[p + 2]
      best.n++
      best.sr += r
      best.sg += g
      best.sb += b
      best.qr += r * r
      best.qg += g * g
      best.qb += b * b
    }
    for (const m of clusters)
      if (m.n) {
        m.r = m.sr / m.n
        m.g = m.sg / m.n
        m.b = m.sb / m.n
      }
  }
  const models = clusters.filter((m) => m.n)
  for (const m of models) {
    m.vr = m.qr / m.n - m.r * m.r + 100
    m.vg = m.qg / m.n - m.g * m.g + 100
    m.vb = m.qb / m.n - m.b * m.b + 100
    m.penalty = 0.5 * Math.log(m.vr * m.vg * m.vb) - Math.log((m.n * step) / count)
  }
  return (i) => {
    const r = colors[i],
      g = colors[i + 1],
      b = colors[i + 2]
    let best = Infinity
    for (const m of models) {
      const likelihood =
        0.5 * ((m.r - r) ** 2 / m.vr + (m.g - g) ** 2 / m.vg + (m.b - b) ** 2 / m.vb) + m.penalty
      best = Math.min(best, likelihood)
    }
    return best
  }
}
function sampled(image, roi, cap) {
  const scale = Math.min(1, cap / Math.max(roi.width, roi.height))
  const w = Math.max(1, Math.round(roi.width * scale)),
    h = Math.max(1, Math.round(roi.height * scale))
  const W = roi.width / w,
    H = roi.height / h
  const colors = new Uint8ClampedArray(4 * w * h)
  for (let y = 0, j = 0; y < h; y++)
    for (let x = 0; x < w; x++, j += 4) {
      const at = 4 * ((roi.y + Math.floor((y + 0.5) * H)) * image.width + roi.x + Math.floor((x + 0.5) * W))
      for (let k = 0; k < 4; k++) colors[j + k] = image.data[at + k]
    }
  return { w, h, W, H, colors }
}
function interior(box, x, y) {
  return x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height
}
function surrounding(doc, s, pad) {
  const x = Math.max(0, s.x - pad),
    y = Math.max(0, s.y - pad)
  return {
    x,
    y,
    width: Math.min(doc.width, s.x + s.width + pad) - x,
    height: Math.min(doc.height, s.y + s.height + pad) - y,
  }
}
export function objectSelection(doc, image, o) {
  const quick = o.kind === 'quick',
    whole = { x: 0, y: 0, width: doc.width, height: doc.height }
  const brush = quick ? shapeSelection(doc, { ...o, kind: 'brush' }) : null
  const box = quick ? brush : o.kind === 'object' ? rectangleSelection(doc, o) : whole
  check(box, '请在图像内框选对象')
  const pad = quick
    ? Math.max(48, Math.round(o.size * 8), Math.round(Math.min(doc.width, doc.height) * 0.12))
    : Math.max(3, Math.ceil(Math.max(box.width, box.height) * 0.16))
  const roi = surrounding(doc, box, pad)
  const { w, h, W, H, colors } = sampled(image, roi, quick ? 216 : 312)
  if (w < 3 || h < 3) return box
  const n = w * h,
    fg = [],
    bg = [],
    force = new Int8Array(n),
    prior = new Float32Array(n),
    seeds = new Uint8ClampedArray(n)
  let alphaCount = 0,
    variance = 0
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const X = roi.x + (x + 0.5) * W,
        Y = roi.y + (y + 0.5) * H
      const dx = ((X - box.x) / box.width) * 2 - 1,
        dy = ((Y - box.y) / box.height) * 2 - 1
      const r2 = dx * dx + dy * dy
      const corner = Math.max(Math.abs(dx), Math.abs(dy))
      const edge = Math.min((x + 0.5) / w, (y + 0.5) / h, (w - 0.5 - x) / w, (h - 0.5 - y) / h)
      const mark = brush && selectionWeight(brush, Math.floor(X), Math.floor(Y)) >= 96
      if (x) variance += diff(colors, i * 4, i * 4 - 4)
      if (y) variance += diff(colors, i * 4, i * 4 - w * 4)
      if (colors[i * 4 + 3] === 0) {
        force[i] = -1
        alphaCount++
        continue
      }
      if (quick) {
        if (mark) {
          fg.push(i)
          force[i] = 1
          seeds[i] = 255
        } else if (edge < 0.08) bg.push(i)
        prior[i] = -0.9 - edge * 0.25
      } else if (!interior(box, X, Y)) {
        force[i] = -1
        bg.push(i)
      } else {
        prior[i] = 0.75 - 1.4 * r2
        if (r2 < 0.43) fg.push(i)
        if (edge < 0.05 || corner > 0.96) bg.push(i)
        if (edge < 0.004 && r2 > 0.9) force[i] = -1
      }
    }
  if (!quick && alphaCount > 0.22 * n) {
    const mask = coverageBytes(box, doc)
    for (let i = 0; i < mask.length; i++) if (mask[i]) mask[i] = image.data[i * 4 + 3]
    return packedSelection(doc, { ...whole, mask })
  }
  if (variance === 0 || !bg.length || !fg.length) return brush || null
  const front = appearance(colors, fg),
    back = appearance(colors, bg),
    net = cutNetwork(n)
  const beta = 0.5 / (variance / (2 * n - w - h) + 10)
  const touch = (i, j) => net.connection(i, j, 0.16 + 3.8 * Math.exp(-beta * diff(colors, 4 * i, 4 * j)))
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const contrast = back(i * 4) - front(i * 4)
      net.bias(i, force[i] ? force[i] * 200 : clip(contrast, -9, 9) + prior[i])
      if (x) touch(i, i - 1)
      if (y) touch(i, i - w)
    }
  const cut = net.solve()
  if (quick) {
    for (let i = 0; i < n; i++) cut[i] = Number(!!cut[i])
    connected(cut, w, h, seeds)
    for (let i = 0; i < n; i++) cut[i] *= 255
  }
  const mask = new Uint8ClampedArray(roi.width * roi.height)
  for (let y = 0, i = 0; y < roi.height; y++) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) / H)) * w
    for (let x = 0; x < roi.width; x++, i++) {
      const X = x + roi.x,
        Y = y + roi.y
      if (!quick && !interior(box, X, Y)) continue
      let value = cut[row + Math.min(w - 1, Math.floor((x + 0.5) / W))]
      if (quick) value = Math.max(value, selectionWeight(brush, X, Y))
      mask[i] = Math.min(value, image.data[(Y * image.width + X) * 4 + 3])
    }
  }
  let result = packedSelection(doc, { ...roi, mask })
  if (!result) return brush
  if (o.antialias !== false)
    result = edgeAware(doc, image, result, Math.min(24, Math.ceil(Math.max(W, H) * 1.3)))
  return result
}
export function skySelection(doc, image, o) {
  const { width: w, height: h, data: a } = image
  const seeds = new Uint8ClampedArray(w * h),
    mask = new Uint8ClampedArray(w * h)
  const sensitivity = number(o.tolerance ?? 32, 0, 255)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const r = a[i * 4],
        g = a[i * 4 + 1],
        b = a[i * 4 + 2]
      const l = (r + 2 * g + b) / 4
      const blue = b - r > 12 && g + 8 >= r && b >= g - 9 && l > 95 - sensitivity * 0.85
      const clouds =
        l > 200 - sensitivity * 0.7 && Math.max(r, g, b) - Math.min(r, g, b) < 25 + sensitivity * 0.45
      if (y / h > 0.9 || !a[i * 4 + 3] || (!blue && !clouds)) continue
      mask[i] = 1
      if (y / h < 0.08) seeds[i] = 255
    }
  connected(mask, w, h, seeds)
  for (let i = 0; i < mask.length; i++) mask[i] *= a[i * 4 + 3]
  const result = packedSelection(doc, { width: w, height: h, mask })
  return o.antialias === false
    ? result
    : edgeAware(doc, image, result, Math.max(1, Math.min(10, Math.round(w / 650))))
}
