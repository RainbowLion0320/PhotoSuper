// Smooth PS type uses 16 coverage samples per pixel. Translate the
// existing stencil by one or two quarter-pixels, keeping each row's
// coverage integral. Estimate the local edge normal with the 3x3 Sobel
// operator. In a partial cell that normal tells us which of its 16
// subpixels are likely to be filled, in order of distance from the edge.
const strips = new Map()
function fractional(n, gx, gy, amount) {
  if (!n) return 0
  if (n === 16) return amount * 4
  if (!gx) return Math.round((n * amount) / 4)
  const k = Math.round((Math.atan2(gx, Math.abs(gy)) * 256) / Math.PI)
  const key = k + amount * 512
  let lookup = strips.get(key)
  if (!lookup) {
    const angle = (k * Math.PI) / 256
    const u = Math.sin(angle),
      v = Math.cos(angle)
    const order = Array.from({ length: 16 }, (_, i) => ({
      z: (i % 4) * u + (i >> 2) * v,
      pass: i % 4 >= 4 - amount,
    }))
    order.sort((a, b) => b.z - a.z)
    lookup = new Uint8Array(17)
    for (let i = 0; i < 16; i++) lookup[i + 1] = lookup[i] + Number(order[i].pass)
    strips.set(key, lookup)
  }
  return lookup[n]
}

export function translateCoverage(grid, width, height, phase) {
  const step = Math.sign(phase),
    amount = Math.abs(phase)
  const out = new Uint8Array(grid.length)
  for (let y = 0; y < height; y++) {
    let carry = 0
    for (let j = 0; j < width; j++) {
      const i = y * width + (step > 0 ? j : width - 1 - j)
      const a = grid[i]
      let take = 0
      if (a === 16) take = 4 * amount
      else if (a) {
        // The stencil has a one-column blank guard on each side.
        const tr = grid[i - width + step] ?? 0,
          tl = grid[i - width - step] ?? 0
        const br = grid[i + width + step] ?? 0,
          bl = grid[i + width - step] ?? 0
        const gx = tr - tl + br - bl + 2 * (grid[i + step] - grid[i - step])
        const gy = bl + br - tr - tl + 2 * ((grid[i + width] ?? 0) - (grid[i - width] ?? 0))
        take = fractional(a, gx, gy, amount)
      }
      out[i] = a - take + carry
      carry = take
    }
  }
  return out
}

// Only single-color, quantized Photoshop stencils qualify. Reject a
// different antialias method, a clipped result or a mixed-color cell.
export function shiftedFigure(before, from, bottom, x0, x1, l, r, dx, phase) {
  const source = before.raw ?? before.data
  const bytes = source.BYTES_PER_ELEMENT
  if (bytes !== 1 && bytes !== 2) return
  const maximum = bytes === 1 ? 255 : 65535
  const width = x1 - x0 + 2,
    height = bottom - from
  const grid = new Uint8Array(width * height)
  const left = x0 - 1 + dx
  let ink
  for (let y = Math.max(before.top, from); y < Math.min(before.bottom, bottom); y++) {
    for (let x = x0; x < x1; x++) {
      const i = 4 * ((y - before.top) * before.width + x - before.left)
      const a = source[i + 3]
      if (!a) continue
      const n = Math.round((a * 16) / maximum)
      if (Math.round((n * maximum) / 16) !== a) return
      if (!ink) ink = source.slice(i, i + 3)
      else if (ink[0] !== source[i] || ink[1] !== source[i + 1] || ink[2] !== source[i + 2]) return
      grid[(y - from) * width + x - x0 + 1] = n
    }
  }
  if (!ink) return
  const values = translateCoverage(grid, width, height, phase)
  for (let x = 0; x < width; x++) {
    if (x + left >= l && x + left < r) continue
    for (let i = x; i < values.length; i += width) if (values[i]) return
  }
  return { values, width, left, l, r, from, bottom, ink, maximum }
}

export function paintFigure(p, after, data, maximum = 255) {
  const { l, r, from, bottom, values, width, ink, left } = p
  const factor = maximum / p.maximum
  for (let y = from; y < bottom; y++) {
    const offset = (y - after.top) * after.width - after.left
    data.fill(0, (offset + l) * 4, (offset + r) * 4)
    for (let x = Math.max(l, left); x < Math.min(r, left + width); x++) {
      const n = values[(y - from) * width + x - left]
      if (!n) continue
      const i = 4 * (offset + x)
      for (let j = 0; j < 3; j++) data[i + j] = Math.round(ink[j] * factor)
      data[i + 3] = Math.round((n * maximum) / 16)
    }
  }
}
