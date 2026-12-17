// Weight fields at an analysis resolution. Final layer masks are evaluated
// at the document resolution against each layer's actual transparency.
import { check, surface, number } from './surface.js'
import { distancePlane } from './distance.js'
import { blurPlane, maskPlane } from './planes.js'
import { cutNetwork } from './segmentation.js'
import { linearSolution } from './align-fit.js'

export const blendMethods = ['panorama', 'focus', 'exposure']
const clip = (n, low, high) => Math.max(low, Math.min(high, n))

function preview(l, d, w, h) {
  const x = w / d.width,
    y = h / d.height
  const ctx = surface(w, h).getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(l.canvas, l.left * x, l.top * y, l.canvas.width * x, l.canvas.height * y)
  const pixels = ctx.getImageData(0, 0, w, h).data,
    alpha = new Float32Array(w * h)
  const opacity = (l.opacity ?? 1) * (l.fillOpacity ?? 1)
  for (let i = 0; i < alpha.length; i++) alpha[i] = (pixels[i * 4 + 3] * opacity) / 255
  if (l.mask || l.vectorMask) {
    // Match the compositor, including density and vector/bitmap combinations.
    let y0 = 0
    for (let row = 0; row < d.height; row += 128) {
      const region = { x: 0, y: row, w: d.width, h: Math.min(128, d.height - row) }
      const field = maskPlane(l, region)
      while (y0 < h) {
        const sy = Math.floor((y0 + 0.5) / y) - row
        if (sy >= region.h) break
        if (field)
          for (let i = 0; i < w; i++) alpha[y0 * w + i] *= field[sy * d.width + Math.floor((i + 0.5) / x)]
        y0++
      }
    }
  }
  return { pixels, alpha, gains: [1, 1, 1] }
}
function matchedGain(a, b) {
  const values = [[], [], []]
  const step = Math.max(1, Math.ceil(a.alpha.length / 24000))
  for (let i = 0; i < a.alpha.length; i += step) {
    if (a.alpha[i] < 0.7 || b.alpha[i] < 0.7) continue
    for (let k = 0; k < 3; k++) {
      const x = a.pixels[4 * i + k],
        y = b.pixels[4 * i + k]
      if (x > 14 && x < 240 && y > 14 && y < 240) values[k].push(Math.log(y / x))
    }
  }
  return values.map((row) => {
    row.sort((a, b) => a - b)
    if (row.length < 30) return null
    const m = row[row.length >> 1]
    const reliable = row.filter((v) => Math.abs(v - m) < 0.14)
    if (reliable.length < row.length * 0.25) return null
    return {
      delta: reliable.reduce((s, v) => s + v, 0) / reliable.length,
      weight: Math.sqrt(reliable.length),
    }
  })
}
function equalize(fields, reference, linear) {
  const n = fields.length
  const rows = [0, 1, 2].map(() => new Float64Array(n * (n + 1)))
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const gains = matchedGain(fields[i], fields[j])
      for (let c = 0; c < 3; c++) {
        const g = gains[c]
        if (!g) continue
        const { weight: w, delta } = g
        for (const [p, q, s] of [
          [i, j, 1],
          [j, i, -1],
        ]) {
          const k = p * (n + 1)
          rows[c][k + p] += w
          rows[c][k + q] -= w
          rows[c][k + n] += w * delta * s
        }
      }
    }
  const rgb = rows.map((a) => {
    for (let k = 0; k < n; k++) a[k * (n + 2)] += k === reference ? 1e7 : 1
    return linearSolution(a, n)
  })
  for (let i = 0; i < n; i++) {
    const f = fields[i]
    const gain = (f.gains = rgb.map((row) =>
      Math.exp(clip(Math.abs(row[i]) < 0.011 ? 0 : row[i], -0.48, 0.48)),
    ))
    if (linear) gain.fill(0.2126 * gain[0] + 0.7152 * gain[1] + 0.0722 * gain[2])
    for (let k = 0; k < f.pixels.length; k += 4) for (let c = 0; c < 3; c++) f.pixels[k + c] *= gain[c]
  }
}
function proximity(a, w, h) {
  const radius = distancePlane(a, w, h, true, 0.38)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) radius[i] = Math.min(x + 1, y + 1, w - x, h - y, radius[i])
  return radius
}

// Insert each view through a two-label cut. Retain exclusive regions,
// favour the interior of each exposure and penalize cutting a moving edge.
function seams(fields, w, h, sigma) {
  const size = w * h
  const labels = new Int16Array(size).fill(-1)
  const distance = new Float32Array(size)
  for (let j = 0; j < fields.length; j++) {
    const src = fields[j],
      field = proximity(src.alpha, w, h)
    const energy = new Float32Array(size),
      bias = new Float32Array(size)
    let shared = 0
    for (let i = 0; i < size; i++) {
      const k = labels[i]
      if (src.alpha[i] < 0.01 || k < 0) continue
      const previous = fields[k],
        p = 4 * i
      shared++
      let e = 0
      for (let c = 0; c < 3; c++) e += Math.abs(previous.pixels[p + c] - src.pixels[p + c])
      const r = field[i],
        s = distance[i]
      energy[i] = 1 + Math.min(65, e * e * 0.00125)
      bias[i] = (0.16 * (r - s)) / (r + s + 1) + 2 * (src.alpha[i] - previous.alpha[i])
    }
    let cut
    if (shared) {
      const graph = cutNetwork(size)
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const old = labels[i] >= 0,
            fresh = src.alpha[i] >= 0.01
          if (!old && !fresh) continue
          graph.bias(i, old && fresh ? bias[i] : fresh ? 1e4 : -1e4)
          if (x && (labels[i - 1] >= 0 || src.alpha[i - 1] >= 0.01))
            graph.connection(i - 1, i, 0.5 * (energy[i] + energy[i - 1]) + 0.15)
          if (y && (labels[i - w] >= 0 || src.alpha[i - w] >= 0.01))
            graph.connection(i - w, i, 0.5 * (energy[i] + energy[i - w]) + 0.15)
        }
      cut = graph.solve()
    }
    for (let i = 0; i < size; i++) {
      if (src.alpha[i] < 0.01 || (labels[i] >= 0 && !cut?.[i])) continue
      labels[i] = j
      distance[i] = field[i]
    }
  }
  for (const [j, f] of fields.entries()) {
    const map = new Float32Array(size)
    for (let i = 0; i < size; i++) if (labels[i] === j) map[i] = 1
    f.weights = sigma > 0 ? blurPlane(map, w, h, sigma, 3, true) : map
  }
}

function sharpness(field, w, h, radius, exposure) {
  const { pixels, alpha } = field
  const luma = new Float32Array(w * h),
    detail = new Float32Array(w * h)
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4
    luma[i] = 0.25 * pixels[p] + 0.625 * pixels[p + 1] + 0.125 * pixels[p + 2]
  }
  // Modified Laplacian at two scales. A coverage check prevents cut-out
  // silhouettes and the rectangular edges of the photograph winning focus.
  for (const step of [1, 3]) {
    const dy = step * w
    for (let y = step; y < h - step; y++)
      for (let x = step, i = y * w + step; x < w - step; x++, i++) {
        if (Math.min(alpha[i], alpha[i - step], alpha[i + step], alpha[i - dy], alpha[i + dy]) < 0.12)
          continue
        const c = luma[i] * 2
        const m = Math.abs(luma[i - step] + luma[i + step] - c) + Math.abs(luma[i - dy] + luma[i + dy] - c)
        detail[i] += Math.max(0, m - 1.5) * (step === 1 ? 1 : 0.18)
      }
  }
  const local = blurPlane(detail, w, h, radius, 3, true)
  if (exposure) {
    for (let i = 0; i < local.length; i++) {
      const p = 4 * i
      let d = 0,
        sat = 0
      for (let c = 0; c < 3; c++) {
        const v = pixels[p + c]
        d += (v - 127.5) ** 2
        sat += (v - luma[i]) ** 2
      }
      local[i] = (local[i] + 2) * Math.exp(-d / (2 * 63 ** 2)) * (1 + Math.sqrt(sat) * 0.019)
    }
  } else {
    const region = blurPlane(local.slice(), w, h, radius * 3, 3, true)
    for (let i = 0; i < local.length; i++) local[i] = local[i] * 0.83 + region[i] * 0.17 + 0.18
  }
  field.weights = local
}
function focusWeights(fields, w, h, sigma, radius, power, exposure) {
  for (const f of fields) sharpness(f, w, h, radius, exposure)
  const max = new Float32Array(w * h)
  for (const { alpha, weights } of fields)
    for (let i = 0; i < max.length; i++) if (alpha[i] > 0.05 && weights[i] > max[i]) max[i] = weights[i]
  for (const f of fields) {
    const a = f.weights
    for (let i = 0; i < max.length; i++) {
      const v = max[i] > 0 && f.alpha[i] > 0.01 ? Math.min(1, a[i] / max[i]) : 0
      a[i] = v ** power
    }
    if (sigma > 0) f.weights = blurPlane(a, w, h, sigma, 3, true)
  }
}
export function blendMaps(doc, layers, o) {
  const method = o.method || 'panorama'
  check(blendMethods.includes(method), '请选择全景、景深或曝光融合')
  const panorama = method === 'panorama',
    exposure = method === 'exposure'
  const size = doc.width * doc.height
  const k = Math.min(1, Math.sqrt(Math.min(panorama ? 108000 : 2300000, 7200000 / layers.length) / size))
  const w = Math.max(1, Math.round(doc.width * k)),
    h = Math.max(1, Math.round(doc.height * k))
  const fields = layers.map((l) => preview(l, doc, w, h))
  const reference = layers.findIndex((l) => l.id === o.reference)
  check(o.reference == null || reference >= 0, '请选择所选图层中的一层作为颜色参考')
  const correct = o.seamless ?? (panorama && ['RGB', 'Grayscale'].includes(doc.mode))
  if (correct) {
    check(!exposure, '曝光融合须保留各张照片的原始明暗')
    check(doc.mode === 'RGB' || doc.mode === 'Grayscale', '统一颜色请使用 RGB 或灰度文档')
    equalize(fields, reference, doc.depth === 32)
  }
  const feather = number(o.feather ?? (panorama ? 12 : exposure ? 6 : 1.4), 0, 512)
  const sigma = feather * k
  if (panorama) seams(fields, w, h, sigma)
  else
    focusWeights(
      fields,
      w,
      h,
      sigma,
      Math.max(0.7, k * number(o.radius ?? 3.6, 0.25, 200)),
      number(o.strength ?? (exposure ? 1 : 5), 0.1, 24),
      exposure,
    )
  for (const f of fields) {
    delete f.pixels
    delete f.alpha
  }
  return { w, h, fields, method, feather }
}
