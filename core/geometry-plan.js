import { check, dimensions, number } from './surface.js'
import { changeMatrix } from './transform-plane.js'
import { renderDocument } from './compositor.js'
import { rectangleQuad, quadBounds, checkedQuad, project } from './projective.js'
import { pathBounds } from './paths.js'

export const geometryOperations = [
  'imageSize',
  'canvasSize',
  'rotateCanvas',
  'crop',
  'trim',
  'revealAll',
  'transform',
]
export const resamplers = ['nearest', 'bilinear', 'bicubic', 'area']
export const anchors = [
  'topLeft',
  'top',
  'topRight',
  'left',
  'center',
  'right',
  'bottomLeft',
  'bottom',
  'bottomRight',
]
export const pageRect = (d) => ({ left: 0, top: 0, right: d.width, bottom: d.height })
export const boundsQuad = (b) => rectangleQuad(b.left, b.top, b.right - b.left, b.bottom - b.top)
export const imageBounds = (l) => ({
  left: l.left || 0,
  top: l.top || 0,
  right: (l.left || 0) + l.canvas.width,
  bottom: (l.top || 0) + l.canvas.height,
})
export const translate = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1]
export const matrixOf = ([a, b, c, d, e, f]) => [a, c, e, b, d, f, 0, 0, 1]
export const asAffine = (m) =>
  Math.abs(m[6]) + Math.abs(m[7]) < 1e-11 && Math.abs(m[8]) > 1e-12
    ? [m[0], m[3], m[1], m[4], m[2], m[5]].map((v) => v / m[8])
    : null
export function projectPoints(m, list) {
  let sign
  const out = []
  for (let i = 0; i < list.length; i += 2) {
    const x = list[i],
      y = list[i + 1],
      z = x * m[6] + y * m[7] + m[8]
    check(
      Math.abs(z) > 1e-10 && (sign == null || sign * z > 0),
      '图层越过透视消失线。请缩小透视幅度或先裁掉画布外像素。',
    )
    sign = z
    const point = project(m, x, y)
    check(
      point.every((a) => Number.isFinite(a) && Math.abs(a) <= 200000),
      '变换后的坐标超出范围',
    )
    out.push(...point)
  }
  return out
}
export function enclosingBounds(list) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const b of list)
    if (b && b.right > b.left && b.bottom > b.top) {
      left = Math.min(left, b.left)
      top = Math.min(top, b.top)
      right = Math.max(right, b.right)
      bottom = Math.max(bottom, b.bottom)
    }
  if (!(left < right && top < bottom)) return null
  return { left, top, right, bottom }
}
export function pixelsIn(l, doc) {
  if (l.children) return enclosingBounds([l.artboard?.rect, ...l.children.map((a) => pixelsIn(a, doc))])
  if (l.canvas) return imageBounds(l)
  const bounds = pathBounds(l.vectorMask?.paths)
  if (bounds)
    return { left: bounds.x, top: bounds.y, right: bounds.x + bounds.w, bottom: bounds.y + bounds.h }
  if (l.placedLayer) {
    const { x, y, width, height } = quadBounds(l.placedLayer.nonAffineTransform || l.placedLayer.transform)
    return { left: x, top: y, right: x + width, bottom: y + height }
  }
  if (l.mask?.canvas) return imageBounds(l.mask)
  if (l.vectorFill) return pageRect(doc)
}
export function layerBounds(d, layers) {
  const b = enclosingBounds(layers.map((l) => pixelsIn(l, d)))
  check(b, '所选图层没有可变换的像素或路径')
  return b
}
function revealRect(d) {
  const r = enclosingBounds([pageRect(d), ...d.layers.map((l) => pixelsIn(l, d))])
  const x = Math.floor(r.left),
    y = Math.floor(r.top)
  return { x, y, width: Math.ceil(r.right) - x, height: Math.ceil(r.bottom) - y }
}
export function trimRect(d, o) {
  const { width: w, height: h } = d
  const mode = o.basedOn ?? 'transparent'
  check(['transparent', 'topLeft', 'bottomRight'].includes(mode), '未知的修边依据')
  const data = renderDocument(d).getContext('2d').getImageData(0, 0, w, h).data
  const key = mode === 'topLeft' ? 0 : data.length - 4
  const epsilon = number(o.tolerance ?? 0, 0, 255, true)
  let x = w,
    y = h,
    right = 0,
    bottom = 0
  for (let j = 0, i = 0; j < h; j++)
    for (let k = 0; k < w; k++, i += 4) {
      if (
        mode === 'transparent'
          ? data[i + 3] <= epsilon
          : Math.abs(data[i] - data[key]) <= epsilon &&
            Math.abs(data[i + 1] - data[key + 1]) <= epsilon &&
            Math.abs(data[i + 2] - data[key + 2]) <= epsilon &&
            Math.abs(data[i + 3] - data[key + 3]) <= epsilon
      )
        continue
      x = Math.min(x, k)
      right = Math.max(right, k + 1)
      y = Math.min(y, j)
      bottom = j + 1
    }
  check(right > x && bottom > y, '整张图均符合修边条件，没有留下的像素')
  if (o.left === false) x = 0
  if (o.right === false) right = w
  if (o.top === false) y = 0
  if (o.bottom === false) bottom = h
  return { x, y, width: right - x, height: bottom - y }
}
// A crop quad describes the requested region in the *input* image, so
// the mapping runs in the opposite direction from layer free transform.
export function pixelDistance(d, value, axis, unit = 'pixels', resolution) {
  const vertical = axis === 1
  const length = vertical ? d.height : d.width
  if (unit === 'percent') return (value * length) / 100
  if (unit === 'points')
    return (value * (resolution ?? (vertical ? d.resolutionY : null) ?? d.resolution ?? 72)) / 72
  check(unit === 'pixels', '未知的尺寸单位')
  return value
}
export function pagePlan(d, o) {
  const w = d.width,
    h = d.height
  let width,
    height,
    m,
    clip = false
  if (['imageSize', 'canvasSize'].includes(o.op)) {
    const image = o.op === 'imageSize'
    const size = (n, i) => {
      if (n == null) return n
      if (!o.unit || o.unit === 'pixels') check(Number.isInteger(n), '像素尺寸必须为整数')
      if (image) check(n > 0, '需要大于零的图像尺寸')
      const q = Math.round(pixelDistance(d, n, i, o.unit, o.resolution))
      return image ? Math.max(1, q) : q
    }
    const both = image && o.unit === 'percent'
    o = {
      ...o,
      width: size(o.width ?? (both ? o.height : undefined), 0),
      height: size(o.height ?? (both ? o.width : undefined), 1),
    }
  }
  if (o.op === 'imageSize') {
    check(o.resolution != null || o.width != null || o.height != null, '请输入图像尺寸或分辨率')
    width = o.width ?? (o.height == null ? w : Math.max(1, Math.round((w * o.height) / h)))
    height = o.height ?? (o.width == null ? h : Math.max(1, Math.round((h * o.width) / w)))
    check(o.resample !== false || (width === w && height === h), '未启用重新采样，像素尺寸不能改变')
    m = [width / w, 0, 0, 0, height / h, 0, 0, 0, 1]
  } else if (o.op === 'canvasSize') {
    width = o.width + (o.relative ? w : 0)
    height = o.height + (o.relative ? h : 0)
    const i = anchors.indexOf(o.anchor ?? 'center')
    check(i >= 0, '未知画布锚点')
    m = translate(Math.floor(((width - w) * (i % 3)) / 2), Math.floor(((height - h) * Math.floor(i / 3)) / 2))
  } else if (o.op === 'rotateCanvas') {
    const a = (number(o.angle ?? 0, -36000, 36000) * Math.PI) / 180
    const c = Math.cos(a),
      s = Math.sin(a)
    const sx = o.flipX ? -1 : 1,
      sy = o.flipY ? -1 : 1
    width = o.expand === false ? w : Math.ceil(w * Math.abs(c) + h * Math.abs(s) - 1e-8)
    height = o.expand === false ? h : Math.ceil(h * Math.abs(c) + w * Math.abs(s) - 1e-8)
    m = [
      c * sx,
      -s * sy,
      (width - sx * c * w + sy * s * h) / 2,
      s * sx,
      c * sy,
      (height - sx * s * w - sy * c * h) / 2,
      0,
      0,
      1,
    ]
  } else {
    if (o.op === 'crop' && !o.quad && (o.x != null || o.y != null || o.height != null))
      check(o.width != null && o.height != null, '请输入完整的裁剪边界')
    const rect =
      o.op === 'trim'
        ? trimRect(d, o)
        : o.op === 'revealAll'
          ? revealRect(d)
          : o.width == null && !o.quad
            ? d.selection
            : o
    check(rect, '请先建立选区或设置裁剪边界')
    const widthOf = (a, i, j) => Math.hypot(a[i] - a[j], a[i + 1] - a[j + 1])
    const q = o.quad ? checkedQuad(o.quad) : null
    width = o.outputWidth ?? rect.width ?? (q && Math.round((widthOf(q, 0, 2) + widthOf(q, 4, 6)) / 2))
    height = o.outputHeight ?? rect.height ?? (q && Math.round((widthOf(q, 0, 6) + widthOf(q, 2, 4)) / 2))
    if (q) m = changeMatrix(q, rectangleQuad(0, 0, width, height))
    else {
      const x = number(rect.x ?? 0),
        y = number(rect.y ?? 0)
      const w = number(rect.width, 0.001, 200000),
        h = number(rect.height, 0.001, 200000)
      const angle = (-number(o.angle ?? 0, -36000, 36000) * Math.PI) / 180
      const c = Math.cos(angle),
        s = Math.sin(angle)
      const sx = width / w,
        sy = height / h
      m = [
        sx * c,
        -sx * s,
        width / 2 + sx * (-c * (x + w / 2) + s * (y + h / 2)),
        sy * s,
        sy * c,
        height / 2 - sy * (s * (x + w / 2) + c * (y + h / 2)),
        0,
        0,
        1,
      ]
    }
    clip = !!o.deletePixels
  }
  dimensions(width, height)
  check(m.every(Number.isFinite), '图像变换无效')
  return { width, height, m, clip }
}
