// Photoshop compares working-space coordinates plus three cyclic
// signed half-differences. In CMYK, black multiplies the light of each
// plate before reducing to bytes. No RGB transform is applied to Lab.
// Grow and Similar allocate 256 levels below reference white and 256
// more over four stops. Do not apply this curve to exact-channel matching.
export function hdrCoordinate(v) {
  if (v <= 0) return 0
  if (v <= 1) return Math.round(255 * v ** (1 / 2.2))
  return Math.min(511, 256 + Math.round(63.75 * Math.log2(v)))
}
export function workingColor(source) {
  const word = source.depth === 16
  const linear = source.depth === 32
  const light = source.mode === 'CMYK'
  const offset = linear ? 256 : 128
  function value(v, k) {
    if (linear) return hdrCoordinate(v)
    if (word) {
      const u = (v + 1) >>> 1
      const z = light ? Math.round((u * ((k + 1) >>> 1)) / 32768) : u
      return Math.round((z * 255) / 32768)
    }
    return light ? Math.round((v * k) / 255) : v
  }
  const out = [0, 0, 0, 0, 0, 0]
  return (red, green, blue, black) => {
    const x = value(red, black),
      y = value(green, black),
      z = value(blue, black)
    out[0] = x
    out[1] = y
    out[2] = z
    out[3] = offset + ((x - y) >> 1)
    out[4] = offset + ((y - z) >> 1)
    out[5] = offset + ((z - x) >> 1)
    return out
  }
}
function beyond(v, low, high) {
  return Math.max(low - v, v - high)
}
export function workingDistance(project, low, high, tolerance, hdr = false) {
  const t = Math.floor(tolerance),
    half = t >> 1
  return (r, g, b, k) => {
    const p = project(r, g, b, k)
    const peak =
      Math.max(beyond(p[0], low[0], high[0]), beyond(p[1], low[1], high[1]), beyond(p[2], low[2], high[2])) -
      t
    const hue =
      Math.max(beyond(p[3], low[3], high[3]), beyond(p[4], low[4], high[4]), beyond(p[5], low[5], high[5])) -
      half
    if (hdr) {
      const z = Math.max(peak, hue)
      return Math.min(127, Math.max(0, z <= 128 ? (z + 1) >> 1 : z >> 1))
    }
    // Two adjacent byte distances usually share a table entry. At the
    // midpoint the 0..255 scale has three values around the center.
    return Math.min(127, Math.max(0, peak <= 128 ? (peak + 1) >> 1 : peak >> 1, hue <= 64 ? hue : hue - 1))
  }
}
export function channelDistance(source, low, high, tolerance) {
  const unit = source.max / 255
  return (r, g, b, k) => {
    const peak = Math.max(
      beyond(r, low[0], high[0]),
      beyond(g, low[1], high[1]),
      beyond(b, low[2], high[2]),
      beyond(k, low[3], high[3]),
    )
    if (peak <= tolerance * unit) return 0
    return Math.min(127, Math.max(1, Math.ceil((peak / unit - tolerance) * 0.5)))
  }
}
export function pointDistance(source, target, tolerance, raw) {
  if (raw) return channelDistance(source, target, target, tolerance)
  const project = workingColor(source)
  const base = project(...target).slice()
  return workingDistance(project, base, base, tolerance)
}
