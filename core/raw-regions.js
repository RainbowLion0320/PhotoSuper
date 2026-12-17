// A local adjustment can be supplied relative to an output crop, or
// anchored to the whole upright sensor so that a subsequent crop does
// not detach brush strokes and gradients from their subjects.
const original = [0, 0, 1, 1]
const width = (rect) => rect[2] - rect[0],
  height = (rect) => rect[3] - rect[1]
const span = (rect, w, h) => Math.min(width(rect) * w, height(rect) * h)
function remap(m, src, dst, w, h) {
  const sx = width(src) / width(dst),
    sy = height(src) / height(dst)
  const point = ([x, y]) => [
    (src[0] - dst[0]) / width(dst) + sx * x,
    (src[1] - dst[1]) / height(dst) + sy * y,
  ]
  if (m.type === 'linear') {
    const p = m.line || [0.5, 0.25, 0.5, 0.65]
    return { ...m, line: [...point(p), ...point(p.slice(2))] }
  }
  if (m.type === 'radial') {
    const p = m.ellipse || [0.5, 0.5, 0.27, 0.33]
    return { ...m, ellipse: [...point(p), p[2] * sx, p[3] * sy] }
  }
  if (m.type === 'brush') {
    const factor = span(src, w, h) / span(dst, w, h)
    return {
      ...m,
      strokes: (m.strokes || []).map((stroke) => ({
        ...stroke,
        radius: stroke.radius * factor,
        points: stroke.points.map(point),
      })),
    }
  }
  return m
}
export function anchorMask(m, crop, w, h) {
  if (m.space === 'image' || m.type === 'color' || m.type === 'luminance') return m
  return { ...remap(m, crop, original, w, h), space: 'image' }
}
export function visibleMask(m, crop, w, h) {
  if (m?.space !== 'image' || crop.every((v, i) => v === original[i])) return m
  return remap(m, original, crop, w, h)
}
export function anchorStroke(stroke, crop, w, h) {
  return anchorMask({ type: 'brush', strokes: [stroke] }, crop, w, h).strokes[0]
}
