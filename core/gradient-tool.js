import { check, number } from './surface.js'
import { gradientFill } from './shape-edit.js'
import { gradientPaintBounds } from './fills.js'
import { packedSelection } from './selection-mask.js'

// Photoshop stores gradients relative to a rectangle. The length of a 100%
// ramp is the chord through its center in the selected direction. For radial,
// reflected and diamond fills the drag starts at the center, not the edge.
function box(d, l, align) {
  return align === false || !l ? { x: 0, y: 0, w: d.width, h: d.height } : gradientPaintBounds(l, d)
}
function chord(b, theta) {
  return Math.min(b.w / (Math.abs(Math.cos(theta)) || 1e-12), b.h / (Math.abs(Math.sin(theta)) || 1e-12))
}
export function gradientGeometry(d, line, style = 'linear', l, align = false) {
  check(Array.isArray(line) && line.length === 4, '请用四个数指定渐变起点和终点')
  const [x1, y1, x2, y2] = line.map((v) => number(v))
  const length = Math.hypot(x2 - x1, y2 - y1)
  check(length > 0.001, '请拖出一段渐变')
  const theta = Math.atan2(y1 - y2, x2 - x1)
  const b = box(d, l, align)
  const linear = style === 'linear'
  const cx = linear ? (x1 + x2) * 0.5 : x1,
    cy = linear ? (y1 + y2) * 0.5 : y1
  // A freshly dragged endpoint can sit exactly on an integer half-vector.
  // Keep it there when the host truncates the projected components. This
  // only applies to new drags. Imported angles and scales stay untouched.
  const dx = Math.abs(x2 - x1) * (linear ? 0.5 : 1),
    dy = Math.abs(y2 - y1) * (linear ? 0.5 : 1)
  const sx = (2 * dx) / b.w,
    sy = (2 * dy) / b.h
  let scale = Math.max(sx, sy),
    angle = (theta * 180) / Math.PI
  const fixed = scale * 6553600
  if ((dx && Number.isInteger(dx)) || (dy && Number.isInteger(dy))) {
    if (Math.round(fixed) < fixed) scale = Math.ceil(fixed) / 6553600
    else if (Number.isInteger(fixed) && sx !== sy && dx && dy && Number.isInteger(sx > sy ? dy : dx)) {
      const direction = Math.sign((x2 - x1) * (y1 - y2)) * (sx > sy ? 1 : -1)
      angle += direction * 1e-10
    }
  }
  return {
    angle,
    offsetX: (cx - b.x - b.w * 0.5) / b.w,
    offsetY: (cy - b.y - b.h * 0.5) / b.h,
    scale,
    align,
  }
}
export function gradientLine(d, l, f = l.vectorFill) {
  const b = box(d, l, f.align)
  const x = b.x + (0.5 + (f.offset?.x || 0)) * b.w,
    y = b.y + (0.5 + (f.offset?.y || 0)) * b.h
  const theta = ((f.angle || 0) * Math.PI) / 180,
    radius = chord(b, theta) * (f.scale ?? 1) * 0.5
  const dx = Math.cos(theta) * radius,
    dy = Math.sin(theta) * radius
  return f.style === 'linear' || !f.style ? [x - dx, y + dy, x + dx, y - dy] : [x, y, x + dx, y - dy]
}
export function gradientParams(d, o, l) {
  const old = l?.vectorFill
  const g = { ...o.gradient }
  if (o.color != null || o.end != null) {
    check(!g.stops, '请使用双色或自定义色标中的一种')
    g.stops = [{ color: o.color }, { color: o.end }]
  }
  if (o.line) {
    const style = g.style ?? old?.style ?? 'linear'
    const align = g.align ?? old?.align ?? false
    let layer = l
    if (!layer && align && o.op === 'gradientLayer' && o.selection) {
      const s = packedSelection(d, o.selection)
      check(s, '渐变选区位于画布外')
      layer = { sourcePaintBounds: { x: s.x, y: s.y, w: s.width, h: s.height } }
    }
    Object.assign(g, gradientGeometry(d, o.line, style, layer, align))
  }
  return g
}
export function rasterGradient(d, o) {
  const g = gradientParams(d, o)
  const target = o.target && o.target !== 'pixels' ? { mode: 'Grayscale' } : d
  return gradientFill(g, null, target)
}
export function gradientLayer(d, o, { command, locate }) {
  let id = o.id
  if (id == null) {
    const gradient = gradientParams(d, o)
    id = command(d, {
      op: 'shape',
      kind: 'fill',
      name: o.name ?? '渐变填充',
      above: o.above,
      gradient,
      maskSelection: !!o.selection,
      selection: o.selection,
    })
  } else {
    const layer = locate(d, id).l
    check(['solid', 'noise'].includes(layer.vectorFill?.type), '请选择可编辑的渐变图层')
    check(o.above == null, '编辑渐变图层时无法指定新位置')
    command(d, { op: 'editShape', id, gradient: gradientParams(d, o, layer) })
    if (o.name != null) command(d, { op: 'set', id, name: o.name })
  }
  if (o.opacity != null || o.blendMode != null)
    command(d, { op: 'set', id, opacity: o.opacity, blendMode: o.blendMode })
  return id
}
