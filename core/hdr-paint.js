// Photoshop stores colors in 32-bit solid / gradient fill descriptors as
// linear components. UI and paint tools use view values. Keep both mappings
// invertible, including out-of-gamut samples, and leave coverage untouched.
import { encodeLinear, decodeLinear } from './precision.js'

function paint(f, curve) {
  if (!f) return f
  const map = (v) => {
    const value = 255 * curve(v / 255)
    // Round only sub-ULP drift around an authored byte color.
    return curve === encodeLinear && Math.abs(value - Math.round(value)) < 1e-10 ? Math.round(value) : value
  }
  function color(c) {
    if (!c) return c
    if ('r' in c) return { ...c, r: map(c.r), g: map(c.g), b: map(c.b) }
    if ('fr' in c) return { ...c, fr: curve(c.fr), fg: curve(c.fg), fb: curve(c.fb) }
    if ('k' in c && !('c' in c)) return { ...c, k: 255 - map(255 - c.k) }
    return c
  }
  if (f.type === 'color') return { ...f, color: color(f.color) }
  if (f.colorStops)
    return { ...f, colorStops: f.colorStops.map((stop) => ({ ...stop, color: color(stop.color) })) }
  return f
}
export function hdrPaint(layer, write = false) {
  const curve = write ? decodeLinear : encodeLinear
  const next = { ...layer }
  if (layer.vectorFill) next.vectorFill = paint(layer.vectorFill, curve)
  if (layer.vectorStroke?.content)
    next.vectorStroke = { ...layer.vectorStroke, content: paint(layer.vectorStroke.content, curve) }
  if (layer.children) next.children = layer.children.map((child) => hdrPaint(child, write))
  return next
}
