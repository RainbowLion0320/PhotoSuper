// grdm stores inverted 16-bit values. On import Photoshop truncates
// the inverted value to hundredths, rounding the ink amount up.
// Store the last word whose decoded ink percentage is the requested one.
const press = (hundredths) => Math.floor((hundredths * 65535) / 10000) / 257
export const mapInkByte = (value) => press(Math.round((value * 10000) / 255))

// Applied to editable CMYK gradient maps in a separate delivery copy.
// Leave noise ramps (including dormant stops) and foreign spaces intact.
export function alignedMap(a) {
  if (a?.type !== 'gradient map' || a.gradientType !== 'solid' || !a.colorStops?.length) return
  let stops = 0,
    components = 0
  const colorStops = a.colorStops.map((s) => {
    if (!s.color || !('c' in s.color)) return s
    let color
    for (const k of 'cmyk') {
      const raw = Math.round(s.color[k] * 257)
      if (!Number.isFinite(raw) || raw < 0 || raw > 65535) continue
      const value = (raw * 10000) / 65535
      if (Math.round(value) === Math.ceil(value)) continue
      color ??= { ...s.color }
      color[k] = press(Math.round(value))
      components++
    }
    if (!color) return s
    stops++
    return { ...s, color }
  })
  if (components) return { adjustment: { ...a, colorStops }, stops, components }
}

export function mapInkPlan(doc) {
  const entries = []
  let stops = 0,
    components = 0
  function visit(layers) {
    for (const l of layers) {
      if (l.children) visit(l.children)
      const aligned = alignedMap(l.adjustment)
      if (!aligned) continue
      entries.push({ id: l.id, name: l.name, stops: aligned.stops, components: aligned.components })
      stops += aligned.stops
      components += aligned.components
    }
  }
  if (doc.mode === 'CMYK' && !doc.fixedChannels) visit(doc.layers)
  return { entries, stops, components }
}
