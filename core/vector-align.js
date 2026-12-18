import { pathPaintBounds } from './path-paint-bounds.js'
import { polygonInset, roundOffset } from './vector-offset.js'
import { unitPixels } from './units.js'

function outerPath(path, radius, stroke) {
  const smooth = roundOffset(path, radius, stroke.lineAlignment === 'center')
  if (smooth) return smooth
  if ((stroke.lineJoinType ?? 'miter') !== 'miter') return
  const corner = polygonInset(path, -radius)
  if (!corner) return
  const limit = (stroke.miterLimit ?? 100) * radius
  const knots = []
  for (let i = 0; i < path.knots.length; i++) {
    const x = corner.coords[2 * i], y = corner.coords[2 * i + 1]
    const [, , a, b] = path.knots[i].points
    if (Math.hypot(x - a, y - b) > limit) return
    knots.push({ points: [x, y, x, y, x, y] })
  }
  return { knots }
}

// sn2P snaps the origin and the size separately. Measure the entire
// painted frame on the 1/32 px grid. The transform comes *after* placing
// the dashes and building the outlines, but before scan conversion. Never
// alter the editable knots, the stroke width or the mask in the document.
export function pixelAlignment(layer, doc, border) {
  const paths = layer.vectorMask?.paths
  if (!layer.usingAlignedRendering || !paths?.length || layer.vectorMask.disable) return
  // A live stroke adds Y extrema as anchors. Either side can define
  // its aligned paint box. A separate vector-mask channel keeps its
  // own grid, even if the rendered border extends beyond it.
  let frame = border && pathPaintBounds(paths.concat(border))
  const stroke = layer.vectorStroke
  const open = paths.some(p => p.open)
  if (!frame && stroke?.strokeEnabled && (open || stroke.lineAlignment !== 'inside')) {
    const radius = unitPixels(stroke.lineWidth, doc) * (!open && stroke.lineAlignment === 'outside' ? 1 : 0.5)
    if (radius > 0 && Number.isFinite(radius)) {
      const outline = !open && paths.map(p => outerPath(p, radius, stroke))
      if (outline && outline.every(Boolean)) frame = pathPaintBounds(outline)
      if (!frame) {
        const b = pathPaintBounds(paths, doc)
        if (!b) return
        const grid = x => Math.round(x * 32) / 32
        const x = grid(b.x - radius), y = grid(b.y - radius)
        frame = { x, y, w: grid(b.x + b.w + radius) - x, h: grid(b.y + b.h + radius) - y }
      }
    }
  }
  const box = frame || pathPaintBounds(paths, doc)
  if (!box) return
  const { x, y, w, h } = box
  const left = Math.round(x), top = Math.round(y)
  const sx = w > 0 ? Math.max(1, Math.round(w)) / w : 1
  const sy = h > 0 ? Math.max(1, Math.round(h)) / h : 1
  if (sx === 1 && sy === 1 && x === left && y === top) return
  return (v, i) => i % 2 ? top + (v - y) * sy : left + (v - x) * sx
}

export function alignContour(path, map) {
  if (!map) return path
  if (path.coords) return { ...path, coords: path.coords.map(map) }
  return { ...path, knots: path.knots.map(k => ({ ...k, points: k.points.map(map) })) }
}
