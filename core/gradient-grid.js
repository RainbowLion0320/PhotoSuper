// Descriptor angles and offsets stay in double precision. The raster grid
// uses a fixed-point *percentage* and integer half-vectors after scaling.
// Keep the operations in document space: a one-ulp change at a coordinate
// boundary can move the end of a ramp by an entire pixel.
const radians = Math.PI / 180
// The axis projection uses a normalized 16-bit integer divisor. Keep
// the numerator at full precision, including for the two diamond axes.
export function gradientDivisor(x, y) {
  const square = x * x + y * y
  if (square < 65536) return square
  const unit = 2 ** (Math.floor(Math.log2(square)) - 15)
  return Math.floor(square / unit) * unit
}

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

// Resolve the table index once in document coordinates. Gradient
// rendering and legacy dither recovery must agree across tile seams.
export function gradientIndex(fill, bounds, radiusSquared) {
  const style = fill.style || fill.type
  const linear = !['radial', 'angle', 'diamond', 'reflected'].includes(style)
  const { ox, oy, vx, vy } = gradientAxis(fill, bounds, linear)
  const length2 = style === 'radial' ? vx * vx + vy * vy : gradientDivisor(vx, vy)
  const angle = style === 'angle' ? angularPhase(vx, vy) : 0
  // Diamond fills use the larger projection on a pair of perpendicular
  // integer diagonals. Rounding each endpoint matters for odd lengths.
  const u = Math.floor((vx - vy) * 0.5),
    v = Math.ceil((vx + vy) * 0.5)
  const square = gradientDivisor(u, v)
  return (x, y) => {
    const dx = x - ox, dy = y - oy
    const along = (dx * vx + dy * vy) / length2,
      across = (dy * vx - dx * vy) / length2
    let t =
      style === 'radial'
        ? radiusSquared ? Math.sqrt((dx * dx + dy * dy) / radiusSquared)
          : Math.hypot(along, across / (fill.aspectRatio || 1))
        : style === 'angle'
          ? ((angularPhase(dx, dy) - angle) & 4095) / 4096
          : style === 'reflected'
            ? Math.abs(along)
            : style === 'diamond'
              ? square
                ? Math.max(Math.abs(dx * u + dy * v), Math.abs(dy * u - dx * v)) / square
                : Math.abs(along) + Math.abs(across)
              : along
    // The radius selects the lower table entry, even in a reversed
    // gradient. Reverse the table index, not the continuous radius.
    if (style === 'radial') t = Math.floor(t * 4096) / 4096
    if (fill.reverse) t = 1 - t
    return Math.round(Math.max(0, Math.min(1, t)) * 4096)
  }
}
