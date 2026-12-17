// Descriptor angles and offsets stay in double precision. The raster grid
// uses a fixed-point *percentage* and integer half-vectors after scaling.
// Keep the operations in document space: a one-ulp change at a coordinate
// boundary can move the end of a ramp by an entire pixel.
const radians = Math.PI / 180
export function gradientAxis(fill, bounds, linear) {
  let a = (fill.angle || 0) % 360
  if (Math.abs(a) > 180) a -= Math.sign(a) * 360
  const halfW = bounds.w / 2,
    halfH = bounds.h / 2
  const cx = bounds.x + halfW,
    cy = bounds.y + halfH
  const offsetX = bounds.w * ((fill.offset?.x || 0) * 100 * 0.01)
  const offsetY = bounds.h * ((fill.offset?.y || 0) * 100 * 0.01)
  const signX = Math.abs(a) <= 90 ? 1 : -1,
    signY = a <= 0 ? 1 : -1
  const angle = a * radians
  const horizontal = Math.abs(Math.sin(angle)) * halfW <= Math.abs(Math.cos(angle)) * halfH
  const degrees = horizontal ? Math.min(Math.abs(a), 180 - Math.abs(a)) : Math.abs(90 - Math.abs(a))
  const chord = (horizontal ? halfW : halfH) * Math.tan(degrees * radians)
  let x = horizontal ? halfW : Math.abs(cx + signX * chord - cx)
  let y = horizontal ? Math.abs(cy + chord - cy) : halfH
  const scale = Math.round((fill.scale ?? 1) * 6553600) / 6553600
  if (scale !== 1) {
    x = Math.trunc(x * scale)
    y = Math.trunc(y * scale)
  }
  x *= signX
  y *= signY
  let ox = Math.trunc((linear ? cx - x : cx) + offsetX)
  let oy = Math.trunc((linear ? cy - y : cy) + offsetY)
  let vx = Math.trunc(cx + x + offsetX) - ox
  let vy = Math.trunc(cy + y + offsetY) - oy
  if (!vx && !vy) {
    const co = Math.cos(angle),
      si = Math.sin(angle)
    const length = Math.max(
      0.00001,
      Math.min(bounds.w / (Math.abs(co) || 1e-10), bounds.h / (Math.abs(si) || 1e-10)) * (fill.scale ?? 1),
    )
    vx = length * co * (linear ? 1 : 0.5)
    vy = -length * si * (linear ? 1 : 0.5)
    ox = cx + offsetX - (linear ? vx / 2 : 0)
    oy = cy + offsetY - (linear ? vy / 2 : 0)
  }
  return { ox, oy, vx, vy }
}

// Both the reference ray and the pixel ray use the same 513-entry
// octant table. Subtract their phases after quantization. This keeps
// nearly collinear pixels on the correct side of the angular seam.
const octant = Uint16Array.from({ length: 513 }, (_, i) => Math.round(Math.atan(i / 512) * 651))
export function angularPhase(dx, dy) {
  if (!dx && !dy) return 0
  const x = Math.abs(dx),
    y = Math.abs(dy)
  const v = Math.min(x, y) / Math.max(x, y)
  let q = octant[Math.round(v * 512)]
  if (y > x) q = 1024 - q
  if (dx < 0) q = 2048 - q
  return dy < 0 ? -q & 4095 : q
}
