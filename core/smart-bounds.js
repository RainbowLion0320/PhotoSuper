// Bounds used for Photoshop's New Placed Layer command. They describe
// editable contents, including hidden layers, not just the visible composite.
import { enclosingBounds, imageBounds, pageRect, pixelsIn } from './geometry-plan.js'
import { pathPaintBounds } from './path-paint-bounds.js'
import { unitPixels } from './shape-paint.js'
import { hasStyles, stylePixelOffset } from './styles.js'

function intersect(a, b) {
  if (!a || !b) return null
  const left = Math.max(a.left, b.left),
    top = Math.max(a.top, b.top),
    right = Math.min(a.right, b.right),
    bottom = Math.min(a.bottom, b.bottom)
  return right > left && bottom > top ? { left, top, right, bottom } : null
}
function grow(b, x, y = x, r = x, t = y) {
  return { left: b.left - x, top: b.top - y, right: b.right + r, bottom: b.bottom + t }
}
function spread(doc, layer, b) {
  const fx = layer.effects
  if (!b || !hasStyles(fx)) return b
  const extents = [b]
  for (const key of ['stroke', 'dropShadow', 'outerGlow', 'innerShadow', 'innerGlow', 'bevel', 'satin']) {
    for (const e of [fx[key]].flat()) {
      if (!e || e.present === false || e.enabled === false || e.opacity === 0) continue
      const size = Math.round(unitPixels(e.size, doc))
      const blur = size ? Math.max(2, size) : 0
      const [x, y] = stylePixelOffset(e, doc, key === 'satin' ? 1 : 0)
      let out
      if (key === 'stroke') {
        const width =
          e.position === 'inside' ? Math.min(2, size) : e.position === 'center' ? Math.ceil(size / 2) : size
        out = grow(b, width + 2)
      } else if (key === 'dropShadow' || key === 'innerShadow') {
        const inner = key === 'innerShadow'
        const start = blur || (inner ? 1 : 5),
          end = blur || (inner ? 0 : 4)
        out = grow(b, start - x, start - y, end + x, end + y)
        if (inner) out = intersect(out, grow(b, 5, 5, 4, 4))
      } else if (key === 'outerGlow' || key === 'innerGlow') {
        const n = blur || (key === 'innerGlow' ? 0 : 4)
        const start = blur ? n - 1 : n
        out = grow(b, start, start, n, n)
        if (key === 'innerGlow') out = intersect(out, grow(b, 4))
      } else if (key === 'satin') {
        const ax = Math.abs(x) + 1,
          ay = Math.abs(y)
        out = intersect(
          grow(b, (blur || 1) + ax, (blur || 1) + ay, blur + ax, blur + ay),
          grow(b, 5, 5, 4, 4),
        )
      } else if (key === 'bevel' && e.style !== 'stroke emboss') {
        const soften = Math.round(unitPixels(e.soften, doc))
        const split = e.style === 'emboss' || e.style === 'pillow emboss'
        const n = size ? Math.max(2, Math.ceil(size / (split ? 2 : 1))) + 1 : 1
        const tail = soften ? Math.max(2, soften) : 0
        const start = n + tail + (tail ? -1 : 0) + (size ? 0 : 1)
        out = grow(b, start, start, n + tail, n + tail)
        if (e.style === 'inner bevel') out = intersect(out, grow(b, 4))
      }
      extents.push(out)
    }
  }
  return enclosingBounds(extents)
}

function vectorExtent(d, l) {
  const v = l.vectorMask,
    s = l.vectorStroke
  if (
    !v ||
    v.disable ||
    v.invert ||
    v.paths?.[0]?.operation === 'subtract' ||
    (l.mask?.vectorMaskDensity ?? 1) < 1
  )
    return pageRect(d)
  const path = pathPaintBounds(v.paths, d)
  if (!path) return pixelsIn(l, d)
  const center = s?.lineAlignment === 'center' || v.paths.some((p) => p.open)
  const width = s?.strokeEnabled ? unitPixels(s.lineWidth, d) : 0
  const margin =
    width * (center ? 0.5 : s?.lineAlignment === 'outside' ? 1 : 0) + (l.mask?.vectorMaskFeather ?? 0) * 3
  return {
    left: Math.floor(path.x - margin),
    top: Math.floor(path.y - margin),
    right: Math.ceil(path.x + path.w + margin),
    bottom: Math.ceil(path.y + path.h + margin),
  }
}
function extent(d, l) {
  if (l.children) return spread(d, l, enclosingBounds(l.children.map((child) => extent(d, child))))
  if (l.type === 'adjustment') return null
  let b = l.vectorFill ? vectorExtent(d, l) : pixelsIn(l, d)
  const m = l.realMask || l.mask
  // Feathered and partially dense masks can contribute outside the recorded
  // rectangle. A mask on a group never shrinks its children's workspace.
  if (
    m?.canvas &&
    !m.disabled &&
    !m.fromVectorData &&
    !m.positionRelativeToLayer &&
    m.defaultColor === 0 &&
    !m.userMaskFeather &&
    (m.userMaskDensity ?? 1) === 1
  )
    b = intersect(b, imageBounds(m))
  return spread(d, l, b)
}
export function smartLayerBounds(d, selected) {
  const b = enclosingBounds(selected.map((l) => extent(d, l)))
  if (!b) return pageRect(d)
  return {
    left: Math.floor(b.left),
    top: Math.floor(b.top),
    right: Math.ceil(b.right),
    bottom: Math.ceil(b.bottom),
  }
}
