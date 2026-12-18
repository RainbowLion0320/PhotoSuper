import { check, number, surface } from './surface.js'
import { packedSelection, rectangleSelection } from './selection-mask.js'
import { pathPlane, readChannel } from './planes.js'
import { hasBrush } from './brush-settings.js'
import { brushField } from './brush-field.js'
import { stroke } from './raster.js'
import { ellipseMask } from './ellipse.js'

export function alphaSelection(doc, box, draw, antialias = true) {
  if (!box) return null
  const c = surface(box.width, box.height),
    ctx = c.getContext('2d')
  ctx.translate(-box.x, -box.y)
  ctx.fillStyle = '#fff'
  draw(ctx)
  const data = ctx.getImageData(0, 0, box.width, box.height).data
  const mask = new Uint8ClampedArray(box.width * box.height)
  for (let j = 0, i = 3; j < mask.length; i += 4, j++)
    mask[j] = antialias ? data[i] : data[i] >= 128 ? 255 : 0
  return packedSelection(doc, { ...box, mask })
}
export function validatePoints(points, minimum = 1) {
  check(Array.isArray(points) && points.length >= minimum && points.length <= 100000, '选区坐标点数量无效')
  for (const p of points) {
    check(Array.isArray(p) && p.length === 2, '请输入坐标对')
    number(p[0])
    number(p[1])
  }
  return points
}
export function pathBounds(doc, points, pad = 1) {
  let x = Infinity,
    y = Infinity,
    u = -Infinity,
    v = -Infinity
  for (const [a, b] of points) {
    x = Math.min(x, a)
    y = Math.min(y, b)
    u = Math.max(u, a)
    v = Math.max(v, b)
  }
  x = Math.max(0, Math.floor(x - pad))
  y = Math.max(0, Math.floor(y - pad))
  const width = Math.min(doc.width, Math.ceil(u + pad)) - x,
    height = Math.min(doc.height, Math.ceil(v + pad)) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}
export function shapeSelection(doc, o) {
  const { kind, antialias = true } = o
  if (kind === 'rectangle') return rectangleSelection(doc, o)
  if (kind === 'row') return rectangleSelection(doc, { x: 0, y: o.y, width: doc.width, height: 1 })
  if (kind === 'column') return rectangleSelection(doc, { x: o.x, y: 0, width: 1, height: doc.height })
  if (kind === 'ellipse') {
    const box = rectangleSelection(doc, o)
    return box && packedSelection(doc, { ...box, mask: ellipseMask(o, box, antialias) })
  }
  if (kind === 'brush' && hasBrush(o)) {
    const mask = brushField(doc, o).run().plane()
    const opacity = number(o.opacity ?? 1, 0, 1)
    for (let i = 0; i < mask.length; i++) mask[i] = opacity * (antialias ? mask[i] : mask[i] >= 128 ? 255 : 0)
    return packedSelection(doc, { x: 0, y: 0, width: doc.width, height: doc.height, mask })
  }
  if (kind === 'brush') {
    const size = number(o.size, 0.1, 4096),
      points = validatePoints(o.points)
    return alphaSelection(
      doc,
      pathBounds(doc, points, Math.ceil(size / 2) + 1),
      (ctx) => {
        ctx.globalAlpha = number(o.opacity ?? 1, 0, 1)
        if (points.length === 1) {
          ctx.beginPath()
          ctx.arc(...points[0], size / 2, 0, Math.PI * 2)
          ctx.fill()
        } else stroke(ctx, points, size, '#ffffff')
      },
      antialias,
    )
  }
  const points = validatePoints(o.points, 3)
  return alphaSelection(
    doc,
    pathBounds(doc, points),
    (ctx) => {
      ctx.beginPath()
      ctx.moveTo(...points[0])
      for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i])
      ctx.closePath()
      ctx.fill('evenodd')
    },
    antialias,
  )
}
export function selectionFromPlane(doc, values, scale = 1, antialias = true) {
  const { width, height } = doc
  check(values?.length === width * height, '蒙版尺寸无效')
  const mask = new Uint8ClampedArray(width * height)
  for (let i = 0; i < values.length; i++)
    mask[i] = antialias ? (values[i] * 255) / scale : values[i] * 2 >= scale ? 255 : 0
  return packedSelection(doc, { width, height, mask })
}
export function pathSelection(doc, v, aa) {
  check(v?.paths?.length, '没有可载入的路径')
  return selectionFromPlane(doc, pathPlane(v, { x: 0, y: 0, w: doc.width, h: doc.height }, doc), 1, aa)
}
export function componentSelection(doc, c, x, y, channel, background = 0) {
  check(c || background, '没有可载入的图层像素')
  return selectionFromPlane(
    doc,
    readChannel(c, x, y, { x: 0, y: 0, w: doc.width, h: doc.height }, channel, background),
  )
}

// Integer half-edge traversal at 50% coverage, oriented so filled pixels
// stay to the right. A right turn at a diagonal contact keeps islands apart.
export function boundaryLoops(s, limit = 300000, threshold = 128) {
  const { x, y, width: w, height: h, mask } = s
  if (!mask)
    return [
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ],
    ]
  const row = w + 1,
    edges = new Map()
  let count = 0
  const add = (p, dir) => {
    if (++count > limit) throw Error('选区轮廓过于复杂，请先平滑或减少杂点')
    edges.set(p, (edges.get(p) || 0) | (1 << dir))
  }
  for (let j = 0, k = 0; j < h; j++)
    for (let i = 0; i < w; i++, k++) {
      if (mask[k] < threshold) continue
      const p = j * row + i
      if (!j || mask[k - w] < threshold) add(p, 0)
      if (i === w - 1 || mask[k + 1] < threshold) add(p + 1, 1)
      if (j === h - 1 || mask[k + w] < threshold) add(p + 1 + row, 2)
      if (!i || mask[k - 1] < threshold) add(p + row, 3)
    }
  const loops = [],
    offset = [1, row, -1, -row]
  for (const start of edges.keys())
    while (edges.get(start)) {
      let a = start,
        dir = 0
      const path = []
      do {
        const available = edges.get(a)
        let next
        for (const k of [1, 0, 3, 2]) {
          const test = (dir + k) % 4
          if (available & (1 << test)) {
            next = test
            break
          }
        }
        check(next != null, '无法闭合选区')
        edges.set(a, available & ~(1 << next))
        if (!path.length || next !== dir) path.push([x + (a % row), y + Math.floor(a / row)])
        dir = next
        a += offset[dir]
      } while (a !== start)
      if (path.length >= 3) loops.push(path)
    }
  return loops
}

function distance2([x, y], [a, b], [u, v]) {
  const dx = u - a,
    dy = v - b
  const t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy || 1)))
  return (x - a - t * dx) ** 2 + (y - b - t * dy) ** 2
}
export function simplifyLine(points, epsilon = 0.6) {
  if (points.length <= 2 || !epsilon) return points
  const keep = new Uint8Array(points.length),
    queue = [[0, points.length - 1]]
  keep[0] = keep[points.length - 1] = 1
  while (queue.length) {
    const [a, b] = queue.pop()
    let best = epsilon ** 2,
      at
    for (let i = a + 1; i < b; i++) {
      const d = distance2(points[i], points[a], points[b])
      if (d > best) {
        best = d
        at = i
      }
    }
    if (at != null) {
      keep[at] = 1
      queue.push([a, at], [at, b])
    }
  }
  return points.filter((p, i) => keep[i])
}
export function pathsFromSelection(selection, tolerance = 1) {
  check(selection, '请先建立选区')
  number(tolerance, 0, 32)
  const paths = []
  for (const loop of boundaryLoops(selection)) {
    const p = simplifyLine([...loop, loop[0]], tolerance).slice(0, -1)
    if (p.length < 3) continue
    // All contours use one even-odd compound path including inner holes.
    paths.push({
      operation: paths.length ? undefined : 'combine',
      fillRule: 'even-odd',
      open: false,
      knots: p.map(([x, y]) => ({ linked: false, points: [x, y, x, y, x, y] })),
    })
  }
  check(paths.length, '没有可用的 50% 轮廓，请降低容差或增大选区')
  return paths
}
