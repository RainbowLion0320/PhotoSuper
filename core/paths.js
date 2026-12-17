import { check, number } from './surface.js'

export const shapeKinds = ['rectangle', 'ellipse', 'line', 'polygon', 'star', 'path', 'fill']
export const booleanOps = ['combine', 'subtract', 'intersect', 'exclude']
export const shapeLabels = {
  rectangle: '矩形',
  ellipse: '椭圆',
  line: '直线',
  polygon: '多边形',
  star: '星形',
  path: '自定路径',
  fill: '填充',
}
export const booleanLabels = {
  combine: '合并形状',
  subtract: '减去顶层形状',
  intersect: '与形状区域相交',
  exclude: '排除重叠形状',
}
export function choice(v, keys) {
  check(keys.includes(v), '无效的矢量选项 ' + v)
  return v
}
export function flag(b) {
  check(typeof b === 'boolean', '需要布尔值')
  return b
}
const unit = (value) => ({ units: 'Pixels', value })
const point = (x, y) => ({ x, y })
const hinge = (x, y, x1 = x, y1 = y, x2 = x, y2 = y, linked = false) => ({
  linked,
  points: [x1, y1, x, y, x2, y2],
})
const corner = (x, y) => hinge(x, y)
const smooth = (x, y, dx, dy) => hinge(x, y, x - dx, y - dy, x + dx, y + dy, true)
const lerp = (a, b, t) => a + (b - a) * t
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]
const kappa = (4 * (Math.sqrt(2) - 1)) / 3
const identity = [1, 0, 0, 1, 0, 0]
export const affinePoint = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f]
export function composeMatrix(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    ...affinePoint(a, b[4], b[5]),
  ]
}
export function transformPaths(paths, m) {
  check(
    Array.isArray(m) && m.length === 6 && m.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000),
    '路径矩阵应含 6 个数值',
  )
  return paths.map((p) => ({
    ...p,
    knots: p.knots.map((k) => {
      const [x0, y0, x, y, x1, y1] = k.points
      return { ...k, points: [...affinePoint(m, x0, y0), ...affinePoint(m, x, y), ...affinePoint(m, x1, y1)] }
    }),
  }))
}
function checkPoint(p, d) {
  check(
    Number.isFinite(p[0]) &&
      Number.isFinite(p[1]) &&
      p[0] >= -16 * d.width &&
      p[0] < 16 * d.width &&
      p[1] >= -16 * d.height &&
      p[1] < 16 * d.height,
    '路径坐标超出 PSD 定点数可表示范围',
  )
}
export function validatePaths(d, paths) {
  check(Array.isArray(paths) && paths.length > 0 && paths.length <= 4096, '请输入 1 到 4096 条子路径')
  let count = 0
  for (const path of paths) {
    check(
      Array.isArray(path.knots) && path.knots.length > 0 && path.knots.length <= 65535,
      '路径缺少锚点或锚点过多',
    )
    count += path.knots.length
    check(count <= 200000, '文档单条复合路径超过 20 万个锚点')
    for (const k of path.knots) {
      check(Array.isArray(k.points) && k.points.length === 6, '每个锚点需要六个坐标')
      for (let i = 0; i < 6; i += 2) checkPoint([k.points[i], k.points[i + 1]], d)
    }
  }
  return paths
}
export function unpackPaths(d, paths, op) {
  check(Array.isArray(paths) && paths.length > 0 && paths.length <= 4096, '路径内容无效')
  const expanded = paths.map((path, i) => {
    const operation = path.operation ?? (i ? undefined : (op ?? 'combine'))
    if (operation != null) choice(operation, booleanOps)
    const fillRule = choice(path.fillRule ?? 'even-odd', ['even-odd', 'non-zero'])
    const open = flag(path.open ?? false)
    check(Array.isArray(path.knots) && path.knots.length <= 65535, '路径需要锚点数组')
    return {
      open,
      operation,
      fillRule,
      knots: path.knots.map((k) => {
        const pts = k.points ?? k
        check(Array.isArray(pts) && (pts.length === 2 || pts.length === 6), '锚点需要 2 或 6 个坐标')
        const points = pts.length === 2 ? [...pts, ...pts, ...pts] : pts.slice()
        const linked = flag(k.linked ?? false)
        if (linked) {
          const [a, b, x, y, c, e] = points
          check(
            Math.abs((a - x) * (e - y) - (b - y) * (c - x)) <
              0.015 * (1 + Math.hypot(a - x, b - y) + Math.hypot(c - x, e - y)),
            '联动手柄应与锚点共线',
          )
        }
        return { points, linked }
      }),
    }
  })
  return validatePaths(d, expanded)
}
function rectKnots(x, y, r, b, rad) {
  const [tl, tr, br, bl] = rad
  const ks = []
  function turn(px, py, dx, dy, ex, ey, radius) {
    if (!radius) {
      ks.push(corner(px, py))
      return
    }
    const t = radius * (1 - kappa)
    const a = px + dx * radius,
      c = py + dy * radius,
      e = px + ex * radius,
      f = py + ey * radius
    ks.push(hinge(a, c, a, c, px + dx * t, py + dy * t, true))
    ks.push(hinge(e, f, px + ex * t, py + ey * t, e, f, true))
  }
  turn(x, y, 0, 1, 1, 0, tl)
  turn(r, y, -1, 0, 0, 1, tr)
  turn(r, b, 0, -1, -1, 0, br)
  turn(x, b, 1, 0, 0, -1, bl)
  return ks
}
function radii(input, w, h) {
  const r = Array.isArray(input) ? input.slice() : [input, input, input, input]
  check(r.length === 4, '四角半径按左上、右上、右下、左下排列')
  r.forEach((v) => number(v, 0, 16384))
  const factor = Math.min(1, w / (r[0] + r[1]), h / (r[1] + r[2]), w / (r[2] + r[3]), h / (r[3] + r[0]))
  return r.map((v) => v * factor)
}
// A Photoshop line is a filled, closed shape with two logical endpoints.
// Its line weight and its optional layer stroke are independent parameters.
function lineContour(o, origin, x, y, r, b) {
  const dx = r - x,
    dy = b - y
  const distance = Math.hypot(dx, dy)
  const weight = number(o.lineWeight ?? (o.strokeWidth || 2), 0.001, 4096)
  const start = flag(o.arrowStart ?? false),
    end = flag(o.arrowEnd ?? false)
  const width = number(o.arrowWidth ?? Math.min(4096, 5 * weight), 0, 4096)
  const length = number(o.arrowLength ?? Math.min(4096, 10 * weight), 0, 4096)
  const concave = number(o.arrowConcavity ?? 0, -50, 50, true)
  const heads = Number(start) + Number(end)
  const normal = width > 0 ? weight / width : 1
  const factor = 1 - (concave / 100) * (1 - normal)
  const reach = heads ? Math.min(length, distance / (heads * Math.max(1, factor))) : 0
  const half = weight / 2
  Object.assign(origin, {
    keyOriginType: 4,
    keyOriginLineStart: point(x, y),
    keyOriginLineEnd: point(r, b),
    keyOriginLineWeight: weight,
    keyOriginLineArrowStart: start,
    keyOriginLineArrowEnd: end,
    keyOriginLineArrowWidth: width,
    keyOriginLineArrowLength: heads ? reach : length,
    keyOriginLineArrowConcavity: concave,
    keyOriginLineWidthArrowUnitPixels: true,
    keyOriginLineLengthArrowUnitPixels: true,
  })
  Object.assign(
    origin,
    lineBounds(origin.keyOriginLineStart, origin.keyOriginLineEnd, heads ? Math.max(width, weight) : weight),
  )
  // Keep older stroke-only recipes as open paths. A horizontal or vertical
  // centerline has no area, so its shape must not be treated as a filled box.
  if (o.centerline && !heads) {
    origin.keyShapeInvalidated = true
    return { open: true, knots: [corner(x, y), corner(r, b)] }
  }
  function side(cx, cy, sign, arrow) {
    const here = (along, across) =>
      corner(
        cx + (sign * (dx * along + dy * across)) / distance,
        cy + (sign * (dy * along - dx * across)) / distance,
      )
    if (!arrow) return [here(0, -half), here(0, half)]
    const neck = reach * factor
    return [here(neck, -half), here(reach, -width / 2), here(0, 0), here(reach, width / 2), here(neck, half)]
  }
  return { open: false, knots: [...side(x, y, 1, start), ...side(r, b, -1, end)] }
}

export function lineBounds(start, end, weight) {
  const w = end.x - start.x,
    h = end.y - start.y
  const scale = weight / (2 * Math.hypot(w, h))
  const dx = h * scale,
    dy = -w * scale
  const corners = [
    point(start.x + dx, start.y + dy),
    point(end.x + dx, end.y + dy),
    point(end.x - dx, end.y - dy),
    point(start.x - dx, start.y - dy),
  ]
  const x = corners.map((v) => v.x),
    y = corners.map((v) => v.y)
  return {
    keyOriginBoxCorners: corners,
    keyOriginShapeBoundingBox: {
      top: unit(Math.min(...y)),
      left: unit(Math.min(...x)),
      bottom: unit(Math.max(...y)),
      right: unit(Math.max(...x)),
    },
  }
}
export function makeGeometry(d, o) {
  const kind = choice(o.kind ?? (o.paths ? 'path' : 'rectangle'), shapeKinds)
  const operation = choice(o.operation ?? 'combine', booleanOps)
  if (kind === 'fill') return {}
  if (kind === 'path') {
    const paths = unpackPaths(d, o.paths, operation)
    return {
      vectorMask: { paths, fillStartsWithAllPixels: false },
      vectorOrigination: {
        keyDescriptorList: paths
          .filter((p, i) => !i || p.operation)
          .map(() => ({ keyShapeInvalidated: true })),
      },
    }
  }
  const x = number(o.x),
    y = number(o.y)
  const line = kind === 'line'
  const w = line ? number(o.x2) - x : number(o.width, 0.001, 16384)
  const h = line ? number(o.y2) - y : number(o.height, 0.001, 16384)
  const r = x + w,
    b = y + h,
    cx = x + w / 2,
    cy = y + h / 2
  const box = {
    left: unit(Math.min(x, r)),
    top: unit(Math.min(y, b)),
    right: unit(Math.max(x, r)),
    bottom: unit(Math.max(y, b)),
  }
  const origin = {
    keyOriginResolution: d.resolution || 72,
    keyOriginShapeBoundingBox: box,
    transform: identity.slice(),
  }
  const corners = [point(x, y), point(r, y), point(r, b), point(x, b)]
  let knots,
    open = false
  if (kind === 'rectangle') {
    const rad = radii(o.radius ?? 0, w, h)
    knots = rectKnots(x, y, r, b, rad)
    origin.keyOriginType = rad.some((v) => v > 0) ? 2 : 1
    origin.keyOriginBoxCorners = corners
    if (origin.keyOriginType === 2)
      origin.keyOriginRRectRadii = {
        topLeft: unit(rad[0]),
        topRight: unit(rad[1]),
        bottomRight: unit(rad[2]),
        bottomLeft: unit(rad[3]),
      }
  } else if (kind === 'ellipse') {
    origin.keyOriginType = 5
    origin.keyOriginBoxCorners = corners
    const dx = (w * kappa) / 2,
      dy = (h * kappa) / 2
    knots = [smooth(cx, y, dx, 0), smooth(r, cy, 0, dy), smooth(cx, b, -dx, 0), smooth(x, cy, 0, -dy)]
  } else if (line) {
    check(w || h, '直线起点与终点不能相同')
    const body = lineContour(o, origin, x, y, r, b)
    open = body.open
    knots = body.knots
  } else {
    const sides = number(o.sides ?? (kind === 'star' ? 5 : 6), 3, 1024, true)
    const ratio = kind === 'star' ? number(o.ratio ?? 0.5, 0.001, 1) : 1
    const rotation = (number(o.rotation ?? -90, -3600, 3600) * Math.PI) / 180
    const n = ratio === 1 ? sides : sides * 2
    knots = Array.from({ length: n }, (_, i) => {
      const t = rotation + (i * Math.PI * 2) / n,
        f = i % 2 ? ratio : 1
      return corner(cx + (Math.cos(t) * w * f) / 2, cy + (Math.sin(t) * h * f) / 2)
    })
    Object.assign(origin, {
      keyOriginType: 8,
      keyOriginBoxCorners: corners,
      keyOriginPolyPixelHSF: d.pixelAspectRatio ?? 1,
      keyOriginPolySides: sides,
      keyOriginPolyStarRatio: ratio,
      keyOriginPolyCornerRadius: 0,
      keyOriginPolyPreviousTightBoxCorners: corners,
      keyOriginPolyTrueRectCorners: corners,
    })
  }
  const paths = validatePaths(d, [{ operation, open, fillRule: 'even-odd', knots }])
  return {
    vectorMask: { paths, fillStartsWithAllPixels: false },
    vectorOrigination: { keyDescriptorList: [origin] },
  }
}

export function segmentPoints(path, index) {
  const a = path.knots[index].points,
    b = path.knots[(index + 1) % path.knots.length].points
  return [a.slice(2, 4), a.slice(4), b.slice(0, 2), b.slice(2, 4)]
}
export function cubic([a, b, c, d], t) {
  const s = 1 - t
  return [0, 1].map((i) => s * s * s * a[i] + 3 * s * s * t * b[i] + 3 * s * t * t * c[i] + t * t * t * d[i])
}
// De Casteljau subdivision keeps a saved curve identical when the user adds an anchor.
export function insertAnchor(path, index, t) {
  number(index, 0, path.knots.length - 1 - Number(path.open), true)
  number(t, 0, 1)
  const [a, b, c, d] = segmentPoints(path, index)
  const e = mix(a, b, t),
    f = mix(b, c, t),
    g = mix(c, d, t)
  const h = mix(e, f, t),
    i = mix(f, g, t),
    j = mix(h, i, t)
  const knots = path.knots.slice(),
    next = (index + 1) % knots.length
  knots[index] = { ...knots[index], points: [...knots[index].points.slice(0, 4), ...e] }
  knots[next] = { ...knots[next], points: [...g, ...knots[next].points.slice(2)] }
  knots.splice(index + 1, 0, { linked: true, points: [...h, ...j, ...i] })
  return { ...path, knots }
}

export function cubicExtrema(a, b, c, d) {
  const A = -a + 3 * b - 3 * c + d,
    B = 2 * (a - 2 * b + c),
    C = b - a
  if (Math.abs(A) < 1e-10) return Math.abs(B) < 1e-10 ? [] : [-C / B]
  const delta = B * B - 4 * A * C
  if (delta < 0) return []
  const s = Math.sqrt(delta)
  return [(-B + s) / (2 * A), (-B - s) / (2 * A)]
}
// PSD stores knots relative to the document, as signed 8.24 numbers.
export function filePathPoint(x, extent) {
  const scale = 0x1000000
  return (Math.round((x / extent) * scale) * extent) / scale
}
// Compute the file coordinates on a copy. A few millionths of a pixel
// can move a knot across a coverage threshold. The raster fallback and
// the saved path must describe the same mask even after repeated edits.
export function filePathMask(mask, doc) {
  if (!mask?.paths) return mask
  const point = (v, i) => filePathPoint(v, i % 2 ? doc.height : doc.width)
  return {
    ...mask,
    paths: mask.paths.map((p) => ({
      ...p,
      knots: p.knots.map((k) => ({ ...k, points: k.points.map(point) })),
    })),
  }
}
export function pathBounds(paths) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  const add = (x, y) => {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  for (const p of paths || []) {
    for (let i = 0; i < p.knots.length; i++) {
      const { points } = p.knots[i]
      add(points[2], points[3])
      if (p.open && i === p.knots.length - 1) break
      const s = segmentPoints(p, i)
      for (let j = 0; j < 2; j++) {
        const [a, b, c, d] = s.map((row) => row[j])
        if (a === b && c === d) continue
        for (const t of cubicExtrema(a, b, c, d)) if (t > 0 && t < 1) add(...cubic(s, t))
      }
    }
  }
  if (!Number.isFinite(left)) return null
  return { x: left, y: top, w: right - left, h: bottom - top }
}
export function moveOrigins(origin, m) {
  if (!origin) return
  const pt = ({ x, y }) => point(...affinePoint(m, x, y))
  return {
    ...origin,
    keyDescriptorList: origin.keyDescriptorList.map((item) => {
      if (item.keyShapeInvalidated && item.keyOriginType !== 4) return item
      const out = { ...item, transform: composeMatrix(m, item.transform || identity) }
      for (const key of [
        'keyOriginBoxCorners',
        'keyOriginPolyPreviousTightBoxCorners',
        'keyOriginPolyTrueRectCorners',
      ])
        if (item[key]) out[key] = item[key].map(pt)
      for (const key of ['keyOriginLineStart', 'keyOriginLineEnd']) if (item[key]) out[key] = pt(item[key])
      if (item.keyOriginType === 4 && out.keyOriginLineStart && out.keyOriginLineEnd) {
        const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))
        if (Math.abs(scale - 1) > 1e-9) {
          for (const key of ['Weight', 'ArrowWidth', 'ArrowLength']) {
            const name = 'keyOriginLine' + key
            if (typeof out[name] === 'number') out[name] *= scale
          }
        }
        if (out.keyOriginLineWeight > 0) {
          const width =
            out.keyOriginLineArrowStart || out.keyOriginLineArrowEnd
              ? Math.max(out.keyOriginLineWeight, out.keyOriginLineArrowWidth || 0)
              : out.keyOriginLineWeight
          const start = out.keyOriginLineStart,
            end = out.keyOriginLineEnd
          if (start.x !== end.x || start.y !== end.y) Object.assign(out, lineBounds(start, end, width))
        }
        return out
      }
      const b = item.keyOriginShapeBoundingBox
      if (b) {
        const a = b.left.value,
          r = b.right.value,
          t = b.top.value,
          h = b.bottom.value
        const xy = [point(a, t), point(r, t), point(r, h), point(a, h)].map(pt)
        const x = xy.map((v) => v.x),
          y = xy.map((v) => v.y)
        out.keyOriginShapeBoundingBox = {
          left: unit(Math.min(...x)),
          top: unit(Math.min(...y)),
          right: unit(Math.max(...x)),
          bottom: unit(Math.max(...y)),
        }
      }
      return out
    }),
  }
}
export function frameOf(l) {
  const entry = l.vectorOrigination?.keyDescriptorList
  const first = entry?.length === 1 ? entry[0] : null
  const kind =
    {
      1: 'rectangle',
      2: 'rectangle',
      4: 'line',
      5: 'ellipse',
      8: first?.keyOriginPolyStarRatio < 1 ? 'star' : 'polygon',
    }[first?.keyOriginType] || (l.vectorMask ? 'path' : 'fill')
  const b = first?.keyOriginShapeBoundingBox,
    rad = first?.keyOriginRRectRadii
  const bounds = pathBounds(l.vectorMask?.paths)
  return {
    kind,
    x: b?.left?.value ?? bounds?.x ?? l.left,
    y: b?.top?.value ?? bounds?.y ?? l.top,
    width: b ? b.right.value - b.left.value : (bounds?.w ?? l.canvas?.width),
    height: b ? b.bottom.value - b.top.value : (bounds?.h ?? l.canvas?.height),
    radius: rad
      ? [rad.topLeft.value, rad.topRight.value, rad.bottomRight.value, rad.bottomLeft.value]
      : undefined,
    sides: first?.keyOriginPolySides,
    ratio: first?.keyOriginPolyStarRatio,
    paths: l.vectorMask?.paths,
    ...(first?.keyOriginLineStart
      ? {
          x: first.keyOriginLineStart.x,
          y: first.keyOriginLineStart.y,
          x2: first.keyOriginLineEnd.x,
          y2: first.keyOriginLineEnd.y,
          lineWeight: first.keyOriginLineWeight,
          centerline: !!l.vectorMask?.paths?.[0]?.open,
          arrowStart: !!first.keyOriginLineArrowStart,
          arrowEnd: !!first.keyOriginLineArrowEnd,
          arrowWidth: first.keyOriginLineArrowWidth,
          arrowLength: first.keyOriginLineArrowLength,
          arrowConcavity: first.keyOriginLineArrowConcavity,
        }
      : {}),
  }
}
