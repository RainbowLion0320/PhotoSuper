import { check, number, surface, color } from './surface.js'
import { renderDocument } from './raster.js'
import { connected, wandMatches, wandRegion } from './wand.js'
import { parseHex } from './colors.js'
import { packedSelection, coverageBytes, selectionWeight } from './selection-mask.js'
import { validatePoints, simplifyLine } from './selection-shape.js'

export { connected }
export function sampleSource(doc, layer, merged = true) {
  const { width, height } = doc
  if (merged || !layer) return renderDocument(doc).getContext('2d').getImageData(0, 0, width, height)
  if (!layer.canvas) {
    check(layer.vectorMask || layer.children, '该图层没有可采样的像素，请选择对所有图层取样')
    const image = renderDocument({ ...doc, layers: [{ ...layer, hidden: false }], recompose: true })
    return image.getContext('2d').getImageData(0, 0, width, height)
  }
  return layer.canvas.getContext('2d').getImageData(-layer.left, -layer.top, width, height)
}

function soften(m, w, h, aa) {
  if (!aa) {
    for (let i = 0; i < m.length; i++) m[i] *= 255
    return m
  }
  const out = new Uint8ClampedArray(m.length)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const t = y ? i - w : i,
        b = y + 1 < h ? i + w : i,
        l = x ? -1 : 0,
        r = x + 1 < w ? 1 : 0
      const n = 4 * m[i] + 2 * (m[t] + m[b] + m[i + l] + m[i + r]) + m[t + l] + m[t + r] + m[b + l] + m[b + r]
      out[i] = Math.min(255, Math.max(0, (n - 3) * 25.5))
    }
  return out
}
function clicked(image, x, y, size = 1) {
  const { width: w, height: h, data: a } = image
  number(x, 0, w - 1, true)
  number(y, 0, h - 1, true)
  const r = Math.floor(number(size, 1, 101, true) / 2)
  const c = [0, 0, 0, 0]
  let n = 0
  for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++)
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) {
      const i = 4 * (j * w + k)
      for (let ch = 0; ch < 4; ch++) c[ch] += a[i + ch]
      n++
    }
  return c.map((v) => Math.round(v / n))
}
function matchMode(o) {
  const mode = o.colorMatch ?? 'photoshop'
  check(typeof mode === 'string' && Object.hasOwn(wandMatches, mode), '未知的颜色匹配方式')
  for (const key of ['merged', 'contiguous', 'antialias'])
    if (o[key] != null) check(typeof o[key] === 'boolean', key + ' 应为布尔值')
  return mode
}
export function magicWand(doc, layer, o, gray) {
  const mode = matchMode(o)
  const merged = o.merged ?? !layer
  const local = o.image || (!merged && gray?.())
  if (mode !== 'display' && !doc.fixedChannels) return wandRegion(doc, layer, o, local)
  const image = local || sampleSource(doc, layer, merged)
  const { data, width, height } = image
  const [r, g, b, a] = clicked(image, o.x, o.y, o.sampleSize)
  const tol = number(o.tolerance ?? 32, 0, 255)
  const m = new Uint8ClampedArray(width * height)
  for (let i = 0, j = 0; i < m.length; i++, j += 4) {
    if (o.boundary && !selectionWeight(o.boundary, i % width, Math.floor(i / width))) continue
    if (!a) m[i] = Number(data[j + 3] === 0)
    else if (data[j + 3])
      m[i] = Number(
        Math.max(Math.abs(r - data[j]), Math.abs(g - data[j + 1]), Math.abs(b - data[j + 2])) <= tol,
      )
  }
  if (o.contiguous !== false) connected(m, width, height, o.y * width + o.x)
  return packedSelection(doc, { width, height, mask: soften(m, width, height, o.antialias !== false) })
}

export const colorFamilies = [
  'sampled',
  'reds',
  'yellows',
  'greens',
  'cyans',
  'blues',
  'magentas',
  'highlights',
  'midtones',
  'shadows',
  'skin',
]
export function colorRange(doc, image, o) {
  const { data: a, width: w, height: h } = image
  const family = o.range ?? 'sampled'
  check(colorFamilies.includes(family), '未知的颜色范围')
  const spread = number(o.fuzziness ?? 40, 0, 255)
  const low = number(o.low ?? (family === 'highlights' ? 190 : 64), 0, 255)
  const high = number(o.high ?? (family === 'shadows' ? 65 : 191), 0, 255)
  if (family === 'midtones') check(high >= low, '中间调范围无效')
  const distance = number(o.distance ?? 0, 0, 40000)
  const samples = []
  if (o.points)
    for (const [x, y] of validatePoints(o.points)) samples.push([...clicked(image, x, y, o.sampleSize), x, y])
  if (o.x != null) samples.push([...clicked(image, o.x, o.y, o.sampleSize), o.x, o.y])
  for (const c of o.colors ?? (o.color ? [o.color] : [])) {
    const { r, g, b } = parseHex(color(c))
    samples.push([r, g, b, 255])
  }
  if (family === 'sampled')
    check(samples.length > 0 && samples.length <= 64, '请用吸管选取 1 到 64 个颜色样本')
  const mask = new Uint8ClampedArray(w * h)
  const ramp = (d) => (d <= 0 ? 1 : spread > 0 ? Math.max(0, 1 - d / spread) : 0)
  const hue = colorFamilies.indexOf(family) - 1
  for (let y = 0, p = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++, i += 4) {
      const r = a[i],
        g = a[i + 1],
        b = a[i + 2],
        alpha = a[i + 3]
      let weight = 0
      if (family === 'sampled') {
        for (const s of samples) {
          let v
          if (!s[3] || !alpha) v = s[3] === alpha ? 1 : 0
          else {
            const dr = r - s[0],
              dg = g - s[1],
              db = b - s[2]
            v = ramp(Math.sqrt(0.3 * dr * dr + 0.53 * dg * dg + 0.17 * db * db))
          }
          if (v && distance && s.length > 4) {
            const d = (s[4] - x) ** 2 + (s[5] - y) ** 2
            v *= Math.max(0, 1 - d / (distance * distance))
          }
          if (v > weight) weight = v
          if (weight === 1) break
        }
      } else if (!alpha) continue
      else if (hue >= 0 && hue < 6) {
        const max = Math.max(r, g, b),
          min = Math.min(r, g, b),
          delta = max - min
        if (delta < 1) continue
        const t = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
        const gap = Math.abs(((t + 6) % 6) - hue)
        weight = Math.max(0, 1 - Math.min(gap, 6 - gap)) * Math.min(1, delta / 32)
      } else if (family === 'skin') {
        const cb = -0.168736 * r - 0.331264 * g + 0.5 * b,
          cr = 0.5 * r - 0.418688 * g - 0.081312 * b
        weight = ramp(2 * Math.max(0, Math.abs(cb + 21) - 15, Math.abs(cr - 26) - 17, 16 - r, b - r))
      } else {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b
        if (family === 'shadows') weight = ramp(lum - high)
        if (family === 'highlights') weight = ramp(low - lum)
        if (family === 'midtones') weight = ramp(Math.max(low - lum, lum - high))
      }
      mask[p] = weight * 255
    }
  return packedSelection(doc, { width: w, height: h, mask })
}

export function similarSelection(doc, image, s, o, layer) {
  check(s, '请先建立选区')
  if (matchMode(o) !== 'display' && !doc.fixedChannels) return wandRegion(doc, layer, o, image, s)
  // The legacy preview option uses a summed-volume table over RGB.
  image ??= sampleSource(doc, layer, o.merged ?? !layer)
  const tol = number(o.tolerance ?? 32, 0, 255, true),
    { data: a, width, height } = image
  const seed = coverageBytes(s, doc)
  const shift = tol >= 32 ? 2 : tol >= 8 ? 1 : 0
  const levels = 256 >> shift,
    n = levels + 1,
    area = n * n
  const table = new Uint32Array(n * n * n)
  let empty = false
  for (let i = 0, j = 0; i < seed.length; i++, j += 4)
    if (seed[i] >= 128) {
      if (!a[j + 3]) {
        empty = true
        continue
      }
      table[(1 + (a[j] >> shift)) * area + (1 + (a[j + 1] >> shift)) * n + 1 + (a[j + 2] >> shift)] = 1
    }
  for (let r = 1; r <= levels; r++)
    for (let g = 1; g <= levels; g++) {
      let run = 0
      for (let b = 1, i = r * area + g * n + 1; b <= levels; b++, i++) {
        run += table[i]
        table[i] = run + table[i - n] + table[i - area] - table[i - area - n]
      }
    }
  const out = new Uint8ClampedArray(width * height),
    lo = new Int32Array(256),
    hi = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    lo[i] = Math.max(i - tol, 0) >> shift
    hi[i] = 1 + (Math.min(i + tol, 255) >> shift)
  }
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    if (!a[j + 3]) {
      out[i] = Number(empty)
      continue
    }
    const r = lo[a[j]] * area,
      R = hi[a[j]] * area,
      g = lo[a[j + 1]] * n,
      G = hi[a[j + 1]] * n,
      b = lo[a[j + 2]],
      B = hi[a[j + 2]]
    const count =
      table[R + G + B] -
      table[r + G + B] -
      table[R + g + B] -
      table[R + G + b] +
      table[r + g + B] +
      table[r + G + b] +
      table[R + g + b] -
      table[r + g + b]
    out[i] = Number(count > 0)
  }
  if (o.kind === 'grow') connected(out, width, height, seed)
  const mask = soften(out, width, height, o.antialias !== false)
  for (let i = 0; i < mask.length; i++) mask[i] = Math.max(mask[i], seed[i])
  return packedSelection(doc, { width, height, mask })
}
export function magneticPoints(image, input, range = 10, contrast = 12) {
  const { width: w, height: h, data } = image
  const points = validatePoints(input, 2)
  const radius = number(range, 1, 128, true),
    size = 2 * radius + 1,
    cost = number(contrast, 0, 100)
  const out = [points[0]]
  let budget = 0
  const pixel = (x, y) => 4 * (Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x)))
  function delta(i, j) {
    return Math.max(
      Math.abs(data[i] - data[j]),
      Math.abs(data[i + 1] - data[j + 1]),
      Math.abs(data[i + 2] - data[j + 2]),
      Math.abs(data[i + 3] - data[j + 3]),
    )
  }
  for (let k = 1; k < points.length; k++) {
    const [x0, y0] = points[k - 1],
      [x1, y1] = points[k],
      dx = x1 - x0,
      dy = y1 - y0
    const len = Math.hypot(dx, dy),
      n = Math.ceil(len)
    if (n < 2) {
      out.push(points[k])
      continue
    }
    budget += n * size
    check(budget <= 26000000, '磁性套索的边界太长，请分段绘制')
    const nx = -dy / len,
      ny = dx / len
    const at = (j, z) => [x0 + (dx * j) / n + nx * (z - radius), y0 + (dy * j) / n + ny * (z - radius)]
    const parent = new Int8Array((n + 1) * size)
    let prev = new Float32Array(size).fill(Infinity),
      next = new Float32Array(size)
    prev[radius] = 0
    for (let j = 1; j <= n; j++) {
      for (let z = 0; z < size; z++) {
        let best = prev[z],
          offset = 0
        for (let i = -2; i <= 2; i++) {
          const cand = prev[z + i] + 0.16 * Math.abs(i)
          if (cand < best) {
            best = cand
            offset = i
          }
        }
        const [px, py] = at(j, z),
          x = Math.round(px),
          y = Math.round(py)
        const edge = Math.max(
          delta(pixel(x - 1, y), pixel(x + 1, y)),
          delta(pixel(x, y - 1), pixel(x, y + 1)),
        )
        const reward = Math.max(0, edge - cost * 1.6) / 255
        next[z] = best + 0.12 * ((z - radius) / radius) ** 2 - reward
        parent[j * size + z] = offset
      }
      const tmp = prev
      prev = next
      next = tmp
    }
    const path = []
    for (let j = n, z = radius; j > 0; j--) {
      path.push(at(j, z))
      z += parent[j * size + z]
    }
    path.reverse()
    for (const p of simplifyLine(path, 0.5)) out.push(p)
  }
  return out
}
