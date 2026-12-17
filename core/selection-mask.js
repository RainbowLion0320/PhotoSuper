// Selections are transient coverage fields in document coordinates.
// A full rectangle needs no allocation. Store partial masks in a tight box.
import { check, number, dimensions, surface } from './surface.js'
import { blurPlane } from './planes.js'
import { resamplePlane, transformedBounds, changeMatrix } from './transform-plane.js'
import { rectangleQuad, quadForChange } from './projective.js'
import { extremumPlane } from './filter-neighborhood.js'

const byte = (v) => Math.min(255, Math.max(0, Math.round(v)))
const offsets = (s) => [s.x, s.y, s.x + s.width, s.y + s.height]
export function selectionBounds(s) {
  const [left, top, right, bottom] = offsets(s)
  return { left, top, right, bottom }
}
export function selectionWeight(s, x, y) {
  if (!s) return 0
  const u = x - s.x,
    v = y - s.y
  return u < 0 || v < 0 || u >= s.width || v >= s.height ? 0 : s.mask ? s.mask[v * s.width + u] : 255
}
export function describeSelection(s) {
  if (!s) return null
  const { x, y, width, height, mask } = s
  let pixels = width * height,
    partial = 0,
    maximum = 255
  if (mask) {
    let sum = 0
    maximum = 0
    for (let i = 0; i < mask.length; i++) {
      const v = mask[i]
      if (v > maximum) maximum = v
      sum += v
      if (v !== 255 && v !== 0) partial++
    }
    pixels = sum / 255
  }
  return {
    x,
    y,
    width,
    height,
    rectangular: !mask,
    area: pixels,
    partial,
    maximum,
    ...(s.engine ? { engine: s.engine, instances: s.instances } : {}),
  }
}
function clipped(doc, x, y, right, bottom) {
  const left = Math.max(0, x),
    top = Math.max(0, y)
  const width = Math.min(doc.width, right) - left,
    height = Math.min(doc.height, bottom) - top
  if (width <= 0 || height <= 0) return null
  dimensions(width, height)
  return { x: left, y: top, width, height }
}
export function rectangleSelection(doc, o) {
  const x = number(o.x, -100000, 100000, true),
    y = number(o.y, -100000, 100000, true)
  const w = number(o.width, 1, 200000, true),
    h = number(o.height, 1, 200000, true)
  return clipped(doc, x, y, x + w, y + h)
}
export function coverageBytes(s, { x = 0, y = 0, width, height }) {
  dimensions(width, height)
  const a = new Uint8ClampedArray(width * height)
  if (!s) return a
  const u = Math.max(x, s.x),
    v = Math.max(y, s.y)
  const end = Math.min(s.x + s.width, x + width),
    bottom = Math.min(s.y + s.height, y + height)
  if (end <= u) return a
  for (let j = v; j < bottom; j++) {
    const at = (j - y) * width + u - x,
      pos = (j - s.y) * s.width + u - s.x
    if (s.mask) a.set(s.mask.subarray(pos, pos + end - u), at)
    else a.fill(255, at, at + end - u)
  }
  return a
}
export function packedSelection(doc, { x = 0, y = 0, width, height, mask }) {
  dimensions(width, height)
  number(x, -200000, 200000, true)
  number(y, -200000, 200000, true)
  if (!mask) return clipped(doc, x, y, x + width, y + height)
  check(
    (mask instanceof Uint8ClampedArray || mask instanceof Uint8Array) && mask.length === width * height,
    '选区蒙版尺寸不符',
  )
  let x0 = width,
    y0 = height,
    x1 = 0,
    y1 = 0,
    solid = 0
  const start = Math.max(0, -x),
    end = Math.min(width, doc.width - x),
    bottom = Math.min(height, doc.height - y)
  for (let v = Math.max(0, -y); v < bottom; v++) {
    for (let u = start, i = v * width + start; u < end; u++, i++) {
      if (!mask[i]) continue
      if (mask[i] === 255) solid++
      if (u < x0) x0 = u
      if (u >= x1) x1 = u + 1
      if (v < y0) y0 = v
      y1 = v + 1
    }
  }
  if (x1 <= x0 || y1 <= y0) return null
  const result = { x: x + x0, y: y + y0, width: x1 - x0, height: y1 - y0 }
  if (solid !== result.width * result.height)
    result.mask =
      width === result.width && height === result.height
        ? mask
        : coverageBytes({ x, y, width, height, mask }, result)
  return result
}
export const combinationModes = ['replace', 'add', 'subtract', 'intersect', 'exclude']
export function combineSelection(doc, a, b, mode = 'replace') {
  check(combinationModes.includes(mode), '未知选区组合方式')
  if (mode === 'replace') return b
  if (!a) return mode === 'subtract' || mode === 'intersect' ? null : b
  if (!b) return mode === 'intersect' ? null : a
  const [x, y, X, Y] = offsets(a),
    [u, v, U, V] = offsets(b)
  const box =
    mode === 'subtract'
      ? { x, y, width: a.width, height: a.height }
      : mode === 'intersect'
        ? clipped(doc, Math.max(x, u), Math.max(y, v), Math.min(X, U), Math.min(Y, V))
        : clipped(doc, Math.min(x, u), Math.min(y, v), Math.max(X, U), Math.max(Y, V))
  if (!box) return null
  if (mode === 'intersect' && !a.mask && !b.mask) return box
  const out = coverageBytes(a, box)
  const start = Math.max(u, box.x),
    end = Math.min(U, box.x + box.width),
    bottom = Math.min(V, box.y + box.height)
  for (let j = Math.max(v, box.y); j < bottom; j++) {
    for (
      let i = start, k = (j - box.y) * box.width + start - box.x, p = (j - v) * b.width + start - u;
      i < end;
      i++, k++, p++
    ) {
      const l = out[k],
        r = b.mask ? b.mask[p] : 255,
        over = (l * r) / 255
      out[k] =
        mode === 'add'
          ? l + r - over
          : mode === 'subtract'
            ? l - over
            : mode === 'intersect'
              ? over
              : l + r - 2 * over
    }
  }
  return packedSelection(doc, { ...box, mask: out })
}
export function invertedSelection(doc, s) {
  const mask = coverageBytes(s, doc)
  for (let i = 0; i < mask.length; i++) mask[i] = 255 - mask[i]
  return packedSelection(doc, { width: doc.width, height: doc.height, mask })
}
export function paddedBox(doc, s, r) {
  return clipped(doc, s.x - r, s.y - r, s.x + s.width + r, s.y + s.height + r)
}
export function featherSelection(doc, s, radius, edges = false) {
  const r = number(radius, 0, 1000)
  if (!s || !r) return s
  const box = paddedBox(doc, s, Math.ceil(3 * r) + 2)
  const { width: w, height: h } = box
  const plane = Float32Array.from(coverageBytes(s, box))
  blurPlane(plane, w, h, r, 3, !edges)
  return packedSelection(doc, { ...box, mask: new Uint8ClampedArray(plane) })
}
// Exact squared Euclidean distance to a binary set. The lower envelope of
// parabolas along each axis avoids a radius-dependent search per pixel.
export function distanceField(mask, w, h, inside = true) {
  dimensions(w, h)
  const out = new Float32Array(w * h),
    far = 1e12
  const edge = Math.max(w, h),
    axis = new Float64Array(edge),
    centers = new Int32Array(edge),
    spans = new Float64Array(edge + 1)
  for (let i = 0; i < w * h; i++) out[i] = mask[i] >= 128 === inside ? 0 : far
  function pass(count, len, stride, step) {
    for (let row = 0, base = 0; row < count; row++, base += step) {
      for (let j = 0; j < len; j++) axis[j] = out[base + j * stride]
      let k = 0
      centers[0] = 0
      spans[0] = -Infinity
      spans[1] = Infinity
      for (let q = 1; q < len; q++) {
        let x
        while (true) {
          const p = centers[k]
          x = ((axis[q] - axis[p]) / (q - p) + q + p) * 0.5
          if (x > spans[k]) break
          k--
        }
        centers[++k] = q
        spans[k] = x
        spans[k + 1] = Infinity
      }
      k = 0
      for (let q = 0; q < len; q++) {
        while (spans[k + 1] < q) k++
        const p = centers[k]
        out[base + q * stride] = (q - p) ** 2 + axis[p]
      }
    }
  }
  pass(h, w, 1, w)
  pass(w, h, w, 1)
  return out
}
function morphology(a, w, h, r, expand, edges) {
  if (!r) return a
  const partial = a.some((n) => n && n < 255)
  if (partial) {
    // Preserve fractional coverage by computing grayscale extrema.
    const plane = new Uint8ClampedArray(a)
    extremumPlane(plane, w, h, r, expand)
    if (edges && !expand)
      for (let j = 0, i = 0; j < h; j++)
        for (let x = 0; x < w; x++, i++) if (Math.min(x, w - 1 - x, j, h - 1 - j) < r) plane[i] = 0
    return plane
  }
  const d = distanceField(a, w, h, expand)
  const out = new Uint8ClampedArray(a.length)
  for (let j = 0, i = 0; j < h; j++)
    for (let x = 0; x < w; x++, i++) {
      const v = edges && !expand ? Math.min(Math.min(x + 1, w - x, j + 1, h - j) ** 2, d[i]) : d[i]
      out[i] = v <= r * r === expand ? 255 : 0
    }
  return out
}
export function modifySelection(doc, s, action, radius, edges = false) {
  check(s, '请先建立选区')
  const r = number(radius, 1, 1000, true)
  const box = paddedBox(doc, s, 2 * r + 2),
    a = coverageBytes(s, box)
  const grow = (data, expand, k = r) => morphology(data, box.width, box.height, k, expand, edges)
  let mask
  if (action === 'expand' || action === 'contract') mask = grow(a, action === 'expand')
  else if (action === 'border') {
    const outer = grow(a, true, Math.floor(r / 2)),
      inner = grow(a, false, Math.ceil(r / 2))
    mask = outer.map((v, i) => v - inner[i])
  } else if (action === 'smooth') {
    const f = Float32Array.from(a)
    blurPlane(f, box.width, box.height, Math.max(0.5, r / 2), 3, !edges)
    mask = new Uint8ClampedArray(f.length)
    for (let i = 0; i < f.length; i++) mask[i] = byte(127.5 + (f[i] - 127.5) * Math.max(2, r))
  } else throw Error('未识别的选区修改')
  return packedSelection(doc, { ...box, mask })
}
export function transformSelection(doc, s, o) {
  check(s, '请先建立选区')
  const src = { ...selectionBounds(s), depth: 8 }
  const q = rectangleQuad(s.x, s.y, s.width, s.height),
    next = quadForChange(q, o)
  const m = changeMatrix(q, next)
  const dst = transformedBounds(src, m)
  const box = clipped(doc, dst.left, dst.top, dst.right, dst.bottom)
  if (!box) return null
  const data = s.mask || new Uint8ClampedArray(s.width * s.height).fill(255)
  const values = resamplePlane(src, data, m, selectionBounds(box), 0, o.interpolation)
  const mask = new Uint8ClampedArray(values.buffer, values.byteOffset, values.length)
  return packedSelection(doc, { ...box, mask })
}
export function maskCanvas(selection) {
  const { width: w, height: h, mask } = selection
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d')
  if (!mask) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    return canvas
  }
  const image = ctx.createImageData(w, h)
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    image.data[j] = image.data[j + 1] = image.data[j + 2] = mask[i]
    image.data[j + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}
export function selectionMask(s) {
  check(s, '请先建立选区')
  return { ...selectionBounds(s), canvas: maskCanvas(s), defaultColor: 0 }
}
