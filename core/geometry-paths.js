import { check } from './surface.js'
import { cubic, moveOrigins, segmentPoints, transformPaths, validatePaths } from './paths.js'
import { project, inverseMatrix } from './projective.js'
import { gradientPaintBounds } from './fills.js'
import { patternOrigin, fixedPattern } from './pattern-origin.js'
import { asAffine, projectPoints } from './geometry-plan.js'
import { translatedBy } from './transform-plane.js'

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
// A projective image of a cubic is rational. Match the derivatives at
// both ends, then subdivide until the interior deviates by < 0.04 px.
function perspectivePath(path, m) {
  const knots = []
  function add(points, linked, level) {
    const h = points.map(([x, y]) => m[6] * x + m[7] * y + m[8])
    check(
      h.every((w) => h[0] * w > 0 && Math.abs(w) > 1e-9),
      '路径跨越透视消失线',
    )
    const [a, b, c, d] = points.map((p) => project(m, ...p))
    const tangent = (x, y, f) => x.map((v, i) => v + f * (y[i] - v))
    const approx = [a, tangent(a, b, h[1] / h[0]), tangent(d, c, h[2] / h[3]), d]
    const precise = [0.25, 0.5, 0.75].every((t) => {
      const [x, y] = project(m, ...cubic(points, t)),
        [u, v] = cubic(approx, t)
      return Math.hypot(x - u, y - v) < 0.04
    })
    if (!precise) {
      check(level < 14, '透视幅度过大，无法保留曲线')
      const [s, u, v, t] = points
      const i = mid(s, u),
        j = mid(u, v),
        k = mid(v, t),
        p = mid(i, j),
        q = mid(j, k),
        r = mid(p, q)
      add([s, i, p, r], true, level + 1)
      return add([r, q, k, t], linked, level + 1)
    }
    const last = knots.at(-1)
    last.points.splice(4, 2, ...approx[1])
    knots.push({ linked, points: [...approx[2], ...d, ...d] })
    check(knots.length < 65535, '透视曲线需要过多锚点')
  }
  if (!path.knots.length) return path
  const start = path.knots[0]
  knots.push({ ...start, points: projectPoints(m, start.points) })
  for (let i = 0; i < path.knots.length - Number(path.open); i++)
    add(segmentPoints(path, i), path.knots[(i + 1) % path.knots.length].linked, 0)
  if (!path.open) knots[0].points.splice(0, 2, ...knots.pop().points.slice(0, 2))
  else knots.at(-1).points.splice(4, 2, ...projectPoints(m, path.knots.at(-1).points.slice(4)))
  return { ...path, knots }
}
export function movedPaths(d, source, m) {
  const affine = asAffine(m)
  if (!source?.paths?.length) return source
  const paths = affine
    ? transformPaths(source.paths, affine)
    : source.paths.map((path) => perspectivePath(path, m))
  return { ...source, paths: validatePaths(d, paths) }
}
export function movedOrigins(origin, m) {
  if (!origin) return
  const affine = asAffine(m)
  if (!affine)
    return {
      ...origin,
      keyDescriptorList: origin.keyDescriptorList.map(() => ({ keyShapeInvalidated: true })),
    }
  const out = moveOrigins(origin, affine)
  const scale = Math.sqrt(Math.abs(affine[0] * affine[3] - affine[1] * affine[2]))
  if (Math.abs(scale - 1) < 1e-9) return out
  const scaled = (value) => (value?.units === 'Pixels' ? { ...value, value: value.value * scale } : value)
  out.keyDescriptorList = out.keyDescriptorList.map((e) => {
    if (e.keyShapeInvalidated) return e
    const next = { ...e }
    if (e.keyOriginRRectRadii)
      next.keyOriginRRectRadii = Object.fromEntries(
        Object.entries(e.keyOriginRRectRadii).map(([k, v]) => [k, scaled(v)]),
      )
    // moveOrigins handles numeric line widths and arrow lengths together.
    if (e.keyOriginLineWeight && typeof e.keyOriginLineWeight !== 'number')
      next.keyOriginLineWeight = scaled(e.keyOriginLineWeight)
    return next
  })
  return out
}
export function movePagePaths(d, m) {
  function change(v) {
    return {
      ...movedPaths(d, v, m),
      geometryChanged: true,
      vectorOrigination: movedOrigins(v.vectorOrigination, m),
    }
  }
  if (d.workPath) {
    d.workPath = change(d.workPath)
    d.workPathChanged = d.pathsChanged = true
  }
  if (d.savedPaths?.length) {
    d.savedPaths = d.savedPaths.map(change)
    d.savedPathsChanged = d.pathsChanged = true
  }
  if (d.workPath?.vectorOrigination || d.savedPaths?.some((p) => p.vectorOrigination))
    d.pathOriginsChanged = true
}
export function styleFactor(m) {
  const affine = asAffine(m)
  return affine ? Math.sqrt(Math.abs(affine[0] * affine[3] - affine[1] * affine[2])) : 1
}
export function scaleEffects(effects, s) {
  const resize = (entry) => {
    if (!entry || typeof entry !== 'object') return entry
    if (Array.isArray(entry)) return entry.map(resize)
    const out = { ...entry }
    for (const key of ['size', 'distance', 'soften', 'chokeMatte', 'blur', 'strokeSize', 'textureDepth'])
      if (out[key]?.units === 'Pixels') out[key] = { ...out[key], value: out[key].value * s }
    return out
  }
  return Object.fromEntries(Object.entries(effects).map(([k, v]) => [k, resize(v)]))
}
function fillBounds(doc, layer, paint) {
  if (paint.type === 'pattern') return { ...patternOrigin(layer, paint), w: 0, h: 0 }
  return paint.align === false ? { x: 0, y: 0, w: doc.width, h: doc.height } : gradientPaintBounds(layer, doc)
}
const near = (a, b) => Math.abs(a - b) < 1e-7
function movePaint(paint, old, src, d, l, m) {
  if (!paint || !['solid', 'pattern', 'noise'].includes(paint.type)) return paint
  const a = fillBounds(old, src, paint),
    b = fillBounds(d, l, paint)
  if (fixedPattern(paint)) return paint
  const dx = translatedBy(m)
  if (dx && near(a.x + dx[0], b.x) && near(a.y + dx[1], b.y) && near(a.w, b.w) && near(a.h, b.h)) return paint
  const theta = ((paint.angle || 0) * Math.PI) / 180
  const ux = Math.cos(theta),
    uy = -Math.sin(theta)
  const scale = styleFactor(m)
  if (paint.type === 'pattern') {
    const aligned = paint.align !== false
    const [x, y] = project(
      m,
      (aligned ? a.x : 0) + (paint.phase?.x || 0),
      (aligned ? a.y : 0) + (paint.phase?.y || 0),
    )
    const X = m[0] * ux + m[1] * uy,
      Y = m[3] * ux + m[4] * uy
    return {
      ...paint,
      angle: (-Math.atan2(Y, X) * 180) / Math.PI,
      scale: scale * (paint.scale ?? 1),
      phase: { x: x - (aligned ? b.x : 0), y: y - (aligned ? b.y : 0) },
    }
  }
  const [x, y] = project(
    m,
    a.x + a.w * (0.5 + (paint.offset?.x || 0)),
    a.y + a.h * (0.5 + (paint.offset?.y || 0)),
  )
  const offset = { x: (x - b.x) / b.w - 0.5, y: (y - b.y) / b.h - 0.5 }
  const inv = inverseMatrix(m)
  // A linear gradient's direction is a covector. A non-uniform scale
  // therefore acts via the inverse transpose of the transform.
  const X = inv[0] * ux + inv[3] * uy,
    Y = inv[1] * ux + inv[4] * uy
  const extent = (box, x, y) => Math.min(box.w / (Math.abs(x) || 1e-12), box.h / (Math.abs(y) || 1e-12))
  const angle = (-Math.atan2(Y, X) * 180) / Math.PI
  const size = ((paint.scale ?? 1) * extent(a, ux, uy)) / extent(b, X, Y)
  const out = { ...paint }
  if (!near(size, paint.scale ?? 1)) out.scale = size
  if (!near(angle, paint.angle ?? 0)) out.angle = angle
  if (!near(offset.x, paint.offset?.x ?? 0) || !near(offset.y, paint.offset?.y ?? 0)) out.offset = offset
  if (Object.keys(out).every((k) => out[k] === paint[k])) return paint
  return out
}
export function moveVectorPaint(old, src, d, l, m, scale, mark) {
  const paint = (p) => movePaint(p, old, src, d, l, m)
  const fill = paint(src.vectorFill)
  if (fill !== src.vectorFill) {
    l.vectorFill = fill
    mark(l, 'vectorFill')
  }
  const stroke = l.vectorStroke
  if (!stroke) return
  const content = paint(stroke.content)
  if (!near(scale, 1) || content !== stroke.content) {
    const lineWidth = stroke.lineWidth
      ? { ...stroke.lineWidth, value: stroke.lineWidth.value * scale }
      : undefined
    l.vectorStroke = { ...stroke, lineWidth, content }
    mark(l, 'vectorStroke')
  }
}
