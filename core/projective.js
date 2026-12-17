import { check, number, dimensions, surface } from './surface.js'
import { straightData, attachData, normalizedOutput } from './precision.js'
import { affinePoint } from './paths.js'
import { editedPlanes } from './process-pixels.js'
import { processImage } from './component-edit.js'

export const rectangleQuad = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h]
export function quadBounds(q) {
  const minX = Math.min(q[0], q[2], q[4], q[6]),
    maxX = Math.max(q[0], q[2], q[4], q[6])
  const minY = Math.min(q[1], q[3], q[5], q[7]),
    maxY = Math.max(q[1], q[3], q[5], q[7])
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}
export function affineQuad(q, m) {
  check(Array.isArray(m) && m.length === 6 && m.every(Number.isFinite), '变换矩阵需要 6 个数值')
  return [0, 2, 4, 6].flatMap((i) => affinePoint(m, q[i], q[i + 1]))
}
export function quadForChange(q, o) {
  if (o.quad != null) return checkedQuad(o.quad)
  const { x, y, width, height } = quadBounds(q)
  const scale = o.scalePercent
  if (scale)
    check(o.width == null && o.height == null && o.x == null && o.y == null, '百分比缩放不能同时指定绝对边界')
  const w = scale
      ? (width * number(scale[0], 0.001, 100000)) / 100
      : o.width == null
        ? width
        : number(o.width, 0.001, 16384),
    h = scale
      ? (height * number(scale[1], 0.001, 100000)) / 100
      : o.height == null
        ? height
        : number(o.height, 0.001, 16384)
  const X = scale ? x + (width - w) / 2 : number(o.x ?? x),
    Y = scale ? y + (height - h) / 2 : number(o.y ?? y)
  const sx = ((o.flipX ? -1 : 1) * w) / width,
    sy = ((o.flipY ? -1 : 1) * h) / height
  const cx = X + w / 2,
    cy = Y + h / 2
  const theta = (number(o.rotation ?? 0, -36000, 36000) * Math.PI) / 180,
    c = Math.cos(theta),
    s = Math.sin(theta)
  const local = affineQuad(q, [sx, 0, 0, sy, -sx * (x + width / 2), -sy * (y + height / 2)])
  const rotated = affineQuad(local, [c, s, -s, c, cx, cy])
  return checkedQuad(o.matrix ? affineQuad(rotated, o.matrix) : rotated)
}
export function checkedQuad(q) {
  check(
    Array.isArray(q) && q.length === 8 && q.every((v) => Number.isFinite(v) && Math.abs(v) <= 200000),
    '请按左上、右上、右下、左下提供 4 个角点',
  )
  let direction
  for (let i = 0; i < 8; i += 2) {
    const j = (i + 2) % 8,
      k = (i + 4) % 8
    const det = (q[j] - q[i]) * (q[k + 1] - q[j + 1]) - (q[k] - q[j]) * (q[j + 1] - q[i + 1])
    check(Math.abs(det) > 1e-6 && (!direction || det * direction > 0), '透视变换不能折叠、交叉或重合')
    direction = det
  }
  return [...q]
}
// Homogeneous transform from the unit square to a convex quadrilateral.
export function homography(q) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = checkedQuad(q)
  const a = x1 - x2,
    b = x3 - x2,
    c = x0 - x1 + x2 - x3,
    d = y1 - y2,
    e = y3 - y2,
    f = y0 - y1 + y2 - y3
  const det = a * e - b * d
  const g = (c * e - b * f) / det,
    h = (a * f - c * d) / det
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1]
}
export function inverseMatrix([a, b, c, d, e, f, g, h, i]) {
  const result = [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ]
  const det = a * result[0] + b * result[3] + c * result[6]
  check(Math.abs(det) > 1e-15, '变换矩阵不可逆')
  return result.map((n) => n / det)
}
export function project(h, u, v) {
  const w = u * h[6] + v * h[7] + h[8]
  return [(u * h[0] + v * h[1] + h[2]) / w, (u * h[3] + v * h[4] + h[5]) / w]
}
// The affine carrier in Trnf is the numerator of the projective map,
// while nonAffineTransform holds the four projected corner locations.
export function placementTransforms(q) {
  const [a, b, c, d, e, f, g, h] = homography(q)
  if (Math.abs(g) + Math.abs(h) < 1e-10) return { transform: [...q], nonAffineTransform: undefined }
  return { transform: [c, f, a + c, d + f, a + b + c, d + e + f, b + c, e + f], nonAffineTransform: [...q] }
}
const clip = (v) => Math.min(1, Math.max(0, v))
const weight = (x) => (x < 1 ? 1 + x * x * (1.5 * x - 2.5) : x < 2 ? 2 + x * (-4 + x * (2.5 - 0.5 * x)) : 0)
const gamma = (x) => (x <= 0 ? 0 : x ** (1 / 2.2))
const linear = (x) => (x < 0 ? -((-x) ** 2.2) : x ** 2.2)
export function samplingTarget(src, w, h, depth, interpolation, document) {
  const W = src.width,
    H = src.height
  const hi = straightData(src)
  const data = hi?.data || src.getContext('2d').getImageData(0, 0, W, H).data
  const float = data instanceof Float32Array
  const scale = float ? 1 : data.BYTES_PER_ELEMENT === 2 ? 1 / 65535 : 1 / 255
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d')
  const im = ctx.createImageData(w, h),
    out = im.data
  const precise = depth > 8 ? normalizedOutput(w, h, depth) : null
  // Resample the original CMYK/Lab channels with the same coverage and
  // footprint as alpha. An RGB preview cannot reconstruct a black plate.
  const plates = document && editedPlanes(src, document)
  const ink = plates?.map((p) => new p.constructor(w * h))
  const sums = plates && new Float64Array(plates.length)
  let r = 0,
    g = 0,
    b = 0,
    alpha = 0
  function accumulate(x, y, factor) {
    const i = 4 * (Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x)))
    const a = data[i + 3] * scale * factor
    if (plates) {
      for (let c = 0; c < plates.length; c++) sums[c] += plates[c][i / 4] * a
    } else {
      r += data[i] * a
      g += data[i + 1] * a
      b += data[i + 2] * a
    }
    alpha += a
  }
  function sample(u, v, cubic) {
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return
    const x = u * W - 0.5,
      y = v * H - 0.5,
      X = Math.floor(x),
      Y = Math.floor(y)
    if (interpolation === 'nearest') return accumulate(Math.floor(x + 0.5), Math.floor(y + 0.5), 1)
    if (cubic) {
      for (let j = Y - 1; j <= Y + 2; j++) {
        const wy = weight(Math.abs(y - j))
        for (let i = X - 1; i <= X + 2; i++) accumulate(i, j, weight(Math.abs(x - i)) * wy)
      }
    } else {
      const fx = x - X,
        fy = y - Y
      accumulate(X, Y, (1 - fx) * (1 - fy))
      accumulate(X + 1, Y, fx * (1 - fy))
      accumulate(X, Y + 1, (1 - fx) * fy)
      accumulate(X + 1, Y + 1, fx * fy)
    }
  }
  function store(i, count) {
    if (plates) {
      if (alpha > 1e-8) {
        const max = depth === 16 ? 65535 : 255
        const pixels = precise?.data || out
        pixels[i + 3] = Math.round(max * clip(alpha / count))
        for (let c = 0; c < plates.length; c++)
          ink[c][i / 4] = Math.round(Math.max(0, Math.min(max, sums[c] / alpha)))
      }
      sums.fill(0)
      alpha = 0
      return
    }
    if (alpha > 1e-8) {
      const mul = scale / alpha,
        R = r * mul,
        G = g * mul,
        B = b * mul,
        A = clip(alpha / count)
      out[i] = 255 * (float ? gamma(R) : R)
      out[i + 1] = 255 * (float ? gamma(G) : G)
      out[i + 2] = 255 * (float ? gamma(B) : B)
      out[i + 3] = 255 * A
      if (precise) {
        const d = precise.data
        if (depth === 32) {
          d[i] = float ? R : linear(R)
          d[i + 1] = float ? G : linear(G)
          d[i + 2] = float ? B : linear(B)
          d[i + 3] = A
        } else {
          d[i] = Math.round(65535 * clip(float ? gamma(R) : R))
          d[i + 1] = Math.round(65535 * clip(float ? gamma(G) : G))
          d[i + 2] = Math.round(65535 * clip(float ? gamma(B) : B))
          d[i + 3] = Math.round(65535 * A)
        }
      }
    }
    alpha = r = g = b = 0
  }
  function finish() {
    if (plates) return processImage(document, { data: precise?.data || out, width: w, height: h }, ink)
    ctx.putImageData(im, 0, 0)
    if (precise) attachData(canvas, precise)
    else if (document) attachData(canvas, { width: w, height: h, data: out })
    return canvas
  }
  return { sample, store, finish }
}
function rasterQuad(t, src, m, x0, y0, w, h, interpolation) {
  const cubic = interpolation === 'bicubic'
  const [a, b, c, d, e, f, g, j, k] = m
  const axis = Math.abs(b) + Math.abs(d) + Math.abs(g) + Math.abs(j) < 1e-10
  const maxAA = interpolation === 'nearest' ? 1 : w * h > 6000000 ? 2 : 4
  for (let row = 0; row < h; row++) {
    const y = y0 + row + 0.5
    for (let col = 0, i = 4 * row * w; col < w; col++, i += 4) {
      const x = x0 + col + 0.5,
        U = a * x + b * y + c,
        V = d * x + e * y + f,
        Q = g * x + j * y + k
      if (Math.abs(Q) < 1e-12) continue
      const u = U / Q,
        v = V / Q
      const du = (a - g * u) / Q,
        dv = (d - g * v) / Q,
        eu = (b - j * u) / Q,
        ev = (e - j * v) / Q
      const edgeX = (Math.abs(du) + Math.abs(eu)) * 0.5,
        edgeY = (Math.abs(dv) + Math.abs(ev)) * 0.5
      if (u < -edgeX || u > 1 + edgeX || v < -edgeY || v > 1 + edgeY) continue
      const boundary = !axis && (u < edgeX || u > 1 - edgeX || v < edgeY || v > 1 - edgeY)
      const nx = Math.min(
        maxAA,
        boundary ? 4 : Math.max(1, Math.round(Math.max(Math.abs(du * src.width), Math.abs(dv * src.height)))),
      )
      const ny = Math.min(
        maxAA,
        boundary ? 4 : Math.max(1, Math.round(Math.max(Math.abs(eu * src.width), Math.abs(ev * src.height)))),
      )
      if (nx === 1 && ny === 1) t.sample(u, v, cubic)
      else
        for (let iy = 0; iy < ny; iy++)
          for (let ix = 0; ix < nx; ix++) {
            const dx = (ix + 0.5) / nx - 0.5,
              dy = (iy + 0.5) / ny - 0.5
            t.sample(u + dx * du + dy * eu, v + dx * dv + dy * ev, cubic && nx * ny <= 4)
          }
      t.store(i, nx * ny)
    }
  }
}
function renderTriangle(t, p, q, r, x0, y0, w, h, cubic) {
  const ax = q[0] - p[0],
    ay = q[1] - p[1],
    bx = r[0] - p[0],
    by = r[1] - p[1]
  const det = ax * by - ay * bx
  if (Math.abs(det) < 1e-10) return
  const X0 = Math.max(x0, Math.floor(Math.min(p[0], q[0], r[0]))),
    X1 = Math.min(x0 + w, Math.ceil(Math.max(p[0], q[0], r[0])))
  const Y0 = Math.max(y0, Math.floor(Math.min(p[1], q[1], r[1]))),
    Y1 = Math.min(y0 + h, Math.ceil(Math.max(p[1], q[1], r[1])))
  for (let y = Y0; y < Y1; y++)
    for (let x = X0; x < X1; x++) {
      const dx = x + 0.5 - p[0],
        dy = y + 0.5 - p[1]
      const a = (dx * by - dy * bx) / det,
        b = (ax * dy - ay * dx) / det,
        c = 1 - a - b
      if (a < -1e-7 || b < -1e-7 || c < -1e-7) continue
      t.sample(c * p[2] + a * q[2] + b * r[2], c * p[3] + a * q[3] + b * r[3], cubic)
      t.store(4 * ((y - y0) * w + x - x0), 1)
    }
}
export function projectedPixels(
  src,
  q,
  { depth = 8, interpolation = 'bicubic', mesh = null, clipBounds = null, document } = {},
) {
  dimensions(src?.width, src?.height)
  check(['nearest', 'bilinear', 'bicubic'].includes(interpolation), '请选择近邻、双线性或双三次插值')
  const m = homography(q)
  const box = quadBounds(q)
  const left = Math.max(clipBounds?.left ?? -Infinity, Math.floor(box.x + 1e-7)),
    top = Math.max(clipBounds?.top ?? -Infinity, Math.floor(box.y + 1e-7))
  const right = Math.min(clipBounds?.right ?? Infinity, Math.ceil(box.x + box.width - 1e-7)),
    bottom = Math.min(clipBounds?.bottom ?? Infinity, Math.ceil(box.y + box.height - 1e-7))
  if (clipBounds && (left >= right || top >= bottom)) return null
  const w = right - left,
    h = bottom - top
  dimensions(w, h)
  if (
    !mesh &&
    w === src.width &&
    h === src.height &&
    q.every((v, i) => Math.abs(v - rectangleQuad(left, top, w, h)[i]) < 1e-7)
  )
    return { left, top, right, bottom, canvas: src }
  const t = samplingTarget(src, w, h, depth, interpolation, document)
  if (!mesh) rasterQuad(t, src, inverseMatrix(m), left, top, w, h, interpolation)
  else {
    const pts = mesh.map((row) => row.map(([x, y, u, v]) => [...project(m, x, y), u, v]))
    for (let j = 1; j < pts.length; j++)
      for (let i = 1; i < pts[j].length; i++) {
        const a = pts[j - 1][i - 1],
          b = pts[j - 1][i],
          c = pts[j][i],
          d = pts[j][i - 1]
        renderTriangle(t, a, b, c, left, top, w, h, interpolation === 'bicubic')
        renderTriangle(t, a, c, d, left, top, w, h, interpolation === 'bicubic')
      }
  }
  return { left, top, right, bottom, canvas: t.finish() }
}
