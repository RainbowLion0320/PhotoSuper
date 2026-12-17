// Angled pattern layers are placed as individually transformed tiles. Their
// centers repeat at the true fractional interval, while rasterization starts
// at an integer pixel. A single inverse transform accumulates visible phase
// errors on repeats with a non-integer bounding box.
const rotated = new WeakMap()
const nearest = (v) => Math.floor(v + 0.5)
const ceil = (v) => Math.ceil(v - 1e-9)
const clamp = (v, max) => Math.min(max, Math.max(0, v))
const colorSample = (v, max) => (max === 1 ? v : clamp(nearest(v), max))
const alphaSample = (v, max) => (max === 1 ? clamp(v, 1) : colorSample(v, max))

function weights(out, t, radius, taps, a, linear) {
  // Float patterns interpolate linearly in each pass, independently of
  // the destination depth. Preserve negative samples and HDR highlights.
  if (linear) {
    for (let k = 0; k < taps; k++) out[k] = Math.max(0, 1 - Math.abs(k - t))
    return
  }
  let sum = 0
  for (let k = 0; k < taps; k++) {
    const x = Math.abs(k - t) / radius
    const w = x < 1 ? 1 + x * x * ((a + 2) * x - (a + 3)) : x < 2 ? a * (x - 1) * (x - 2) ** 2 : 0
    out[k] = w
    sum += w
  }
  for (let k = 0; k < taps; k++) out[k] /= sum
}
// Pattern resize uses the sharper reduction kernel at the effective
// raster size. A dimension that stays at its original size is a copy.
// The horizontal pass is clipped to bytes before the vertical pass.
function raster({ data, w, h, max }, W, H) {
  const ratio = H === h ? W / w : H / h
  const radius = ratio > 1 ? 1.15 : Math.min(16, 1.05 / ratio)
  const shape = ratio > 1 ? -0.625 : -1 - (1 - ratio) * 1.6
  const half = max === 1 ? 1 : Math.ceil(2 * radius),
    taps = half * 2
  const X = new Float64Array(taps),
    Y = new Float64Array(taps)
  const cols = new Int32Array(taps)
  return (x, y, out) => {
    // Resizing selects the nearest phase. Later scanline interpolation
    // steps from the leading edge of each phase.
    x = nearest(x * 128) / 128
    y = nearest(y * 128) / 128
    const x0 = Math.floor(x) + 1 - half,
      y0 = Math.floor(y) + 1 - half
    weights(X, x - x0, W === w ? 1 : radius, taps, shape, max === 1)
    weights(Y, y - y0, H === h ? 1 : radius, taps, shape, max === 1)
    for (let k = 0; k < taps; k++) cols[k] = 4 * clamp(x0 + k, w - 1)
    let a = 0,
      r = 0,
      g = 0,
      b = 0
    for (let row = 0; row < taps; row++) {
      if (!Y[row]) continue
      const j = 4 * w * clamp(y0 + row, h - 1)
      let alpha = 0,
        red = 0,
        green = 0,
        blue = 0
      for (let col = 0; col < taps; col++) {
        const pos = j + cols[col],
          weight = X[col]
        red += weight * data[pos]
        green += weight * data[pos + 1]
        blue += weight * data[pos + 2]
        alpha += weight * data[pos + 3]
      }
      a += Y[row] * alphaSample(alpha, max)
      r += Y[row] * colorSample(red, max)
      g += Y[row] * colorSample(green, max)
      b += Y[row] * colorSample(blue, max)
    }
    out[0] = colorSample(r, max)
    out[1] = colorSample(g, max)
    out[2] = colorSample(b, max)
    out[3] = alphaSample(a, max)
  }
}
// Reduce by whole source cells before interpolating very small repeats.
// The float path goes straight to target size at 2:1. The cubic path
// limits its remaining footprint to 4:1. Each interval includes its
// lower edge and excludes its upper edge, with both boundaries floored.
function prefilter(pattern, W, H) {
  const { w, h, max, data } = pattern
  const target = (src, dst) =>
    dst === 1 ? 1 : max === 1 ? (dst * 2 <= src ? dst : src) : Math.min(src, dst * 4)
  const cols = target(w, W),
    rows = target(h, H)
  if (cols === w && rows === h) return pattern
  const Type = max === 1 ? Float32Array : max === 32768 ? Uint16Array : Uint8Array
  const out = new Type(cols * rows * 4)
  const sum = new Float64Array(4)
  for (let y = 0, pos = 0; y < rows; y++) {
    const y0 = Math.floor((y * h) / rows),
      y1 = Math.floor(((y + 1) * h) / rows)
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor((x * w) / cols),
        x1 = Math.floor(((x + 1) * w) / cols)
      sum.fill(0)
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) {
          const q = 4 * (j * w + i)
          for (let k = 0; k < 4; k++) sum[k] += data[q + k]
        }
      const n = (x1 - x0) * (y1 - y0)
      for (let k = 0; k < 4; k++) out[pos++] = max === 1 ? sum[k] / n : nearest(sum[k] / n)
    }
  }
  return { w: cols, h: rows, data: out, max }
}

// Resize before rotating. Combining both transformations in one kernel
// changes fine line contrast, especially around 45 degrees. The direct
// mapped cache bounds memory even at very high magnifications.
function scaledSource(source, W, H) {
  const pattern = prefilter(source, W, H)
  const { w, h } = pattern
  if (W === w && H === h) {
    const data = pattern.data
    return (x, y, out) => {
      const i = 4 * (y * w + x)
      for (let k = 0; k < 4; k++) out[k] = data[i + k]
    }
  }
  const draw = raster(pattern, W, H)
  const size = Math.min(W * H, 65536)
  const Type = pattern.max === 1 ? Float32Array : pattern.max === 32768 ? Uint16Array : Uint8Array
  const pixels = new Type(size * 4)
  const keys = new Float64Array(size)
  return (x, y, out) => {
    const id = y * W + x
    const idx = size < 65536 ? id : (Math.imul(x, 257) ^ Math.imul(y, 40507)) & 65535
    const pos = 4 * idx
    if (keys[idx] !== id + 1) {
      draw(clamp(((x + 0.5) * w) / W - 0.5, w - 1), clamp(((y + 0.5) * h) / H - 0.5, h - 1), out)
      for (let k = 0; k < 4; k++) pixels[pos + k] = out[k]
      keys[idx] = id + 1
    }
    for (let k = 0; k < 4; k++) out[k] = pixels[pos + k]
  }
}

function shearRaster(read, W, H, turns, slope, major, max) {
  const p = new Float64Array(4),
    wx = new Float64Array(4),
    wy = new Float64Array(4)
  const w = turns % 2 ? H : W,
    h = turns % 2 ? W : H
  // Quantize scanline origins and lengths to 1/256 of an output pixel.
  // Each pass then selects one of 128 cubic phases on the source grid.
  // Use the continuous y for the horizontal shear to keep rows aligned.
  const rowSpan = nearest(w * major * 256),
    columnSpan = nearest((h / major) * 256)
  // Truncate the phase increment before advancing. Direct division can
  // incorrectly reach the next phase when the ratio is not binary-exact.
  const fixed = 2 ** 32
  const stepX = Math.floor(((w * 128) / rowSpan) * fixed) / fixed
  const stepY = Math.floor(((h * 128) / columnSpan) * fixed) / fixed
  return (x, y, out, i) => {
    const vy = Math.floor(nearest((y / major) * 256) * stepY) / 128
    const top = Math.floor(vy) - 1
    weights(wy, vy - top, 1, 4, -0.75, max === 1)
    let a = 0,
      r = 0,
      g = 0,
      b = 0
    for (let j = 0; j < 4; j++) {
      if (!wy[j]) continue
      const v = clamp(top + j, h - 1)
      const position = nearest((x - slope * (v - y)) * major * 256)
      const u = Math.floor(position * stepX) / 128
      const left = Math.floor(u) - 1
      weights(wx, u - left, 1, 4, -0.75, max === 1)
      let alpha = 0,
        red = 0,
        green = 0,
        blue = 0
      for (let k = 0; k < 4; k++) {
        if (!wx[k]) continue
        const col = clamp(left + k, w - 1)
        if (turns === 0) read(col, v, p)
        else if (turns === 1) read(W - 1 - v, col, p)
        else if (turns === 2) read(W - 1 - col, H - 1 - v, p)
        else read(v, H - 1 - col, p)
        const t = wx[k]
        alpha += t * p[3]
        red += t * p[0]
        green += t * p[1]
        blue += t * p[2]
      }
      a += wy[j] * alphaSample(alpha, max)
      r += wy[j] * colorSample(red, max)
      g += wy[j] * colorSample(green, max)
      b += wy[j] * colorSample(blue, max)
    }
    out[i] = colorSample(r, max) * (255 / max)
    out[i + 1] = colorSample(g, max) * (255 / max)
    out[i + 2] = colorSample(b, max) * (255 / max)
    out[i + 3] = alphaSample(a, max) / max
    return out
  }
}

function transform(pattern, scale, degree) {
  const { w, h } = pattern
  const theta = degree * (Math.PI / 180)
  // At exactly 45 degrees Adobe uses identical sine and cosine magnitudes.
  // A one-ulp difference can send a diagonal boundary to the opposite tile.
  const c = Math.cos(theta),
    s = Math.abs(degree) === 45 ? Math.sign(degree) * Math.SQRT1_2 : Math.sin(theta)
  const ac = Math.abs(c),
    as = Math.abs(s)
  const periodX = w * scale,
    periodY = h * scale
  const anchorX = Math.floor(w / 2) * scale,
    anchorY = Math.floor(h / 2) * scale
  const W = Math.max(1, Math.floor(periodX + 1e-9))
  const H = ceil(anchorY) + ceil(periodY - anchorY)
  const width = W * ac + H * as,
    height = H * ac + W * as
  const left = ceil(anchorX) + ceil((width - W - 1) / 2)
  const top = ceil(anchorY) + ceil((height - H - 1) / 2)
  // Subpixel phase of the rasterizer after the nearest quarter turn.
  // Its vertical shear is asymmetric for positive and negative angles.
  let angle = degree % 360
  if (Math.abs(angle) > 180) angle -= Math.sign(angle) * 360
  angle %= 90
  if (Math.abs(angle) > 45) angle -= Math.sign(angle) * 90
  const turns = ((Math.round((degree - angle) / 90) % 4) + 4) % 4
  const major = Math.max(ac, as),
    minor = Math.min(ac, as),
    shear = minor / major
  const inset = (1 - major) / 2
  const offset =
    angle >= 0
      ? (-inset * (1 + minor)) / major
      : -(ceil(width) - width) * shear - (inset * (1 - minor)) / major
  const dx = inset - Math.min(c, 0) * W - Math.min(s, 0) * H
  const dy = offset - Math.min(c, 0) * H + Math.max(s, 0) * W
  const sample = shearRaster(
    scaledSource(pattern, W, H),
    W,
    H,
    turns,
    angle < 0 ? -shear : shear,
    major,
    pattern.max,
  )
  // Compute the inverse of the full scale/rotate/translate matrix. Each
  // pixel wraps in the pattern's own space before mapping to the integral
  // rotated tile. Rounding the center instead moves half-pixel repeats.
  const A = c * scale,
    B = s * scale,
    det = A * A + B * B
  const C = A / det,
    S = B / det
  const hx = Math.floor(w / 2),
    hy = Math.floor(h / 2)
  // The host rounds in the original tile's coordinate system, then
  // translates the resulting integer into the padded rotation raster.
  // Folding the translation into the matrix changes half-pixel ties at
  // quarter turns (the floating point spacing changes at powers of two).
  const originX = hx - (A * hx + B * hy)
  const originY = hy - (A * hy - B * hx)
  const shiftX = left - hx,
    shiftY = top - hy
  const stride = ceil(width),
    rows = ceil(height)
  const cache = stride * rows <= 131072 ? new Float32Array(stride * rows * 4).fill(-1) : null
  return (ox, oy) => {
    const phaseX = (B * oy - A * ox) / det
    const phaseY = (-B * ox - A * oy) / det
    return (x, y, out, i = 0) => {
      const px = x * C - y * S + phaseX,
        py = x * S + y * C + phaseY
      let u = px - Math.floor(px / w) * w,
        v = py - Math.floor(py / h) * h
      // Negative positions within half an ulp of the leading edge can
      // round up to exactly the width/height after wrapping.
      if (u === w) u = 0
      if (v === h) v = 0
      const tx = clamp(nearest(A * u + B * v + originX) + shiftX, stride - 1)
      const ty = clamp(nearest(A * v - B * u + originY) + shiftY, rows - 1)
      const j = 4 * (ty * stride + tx)
      if (!cache || cache[j + 3] < 0) {
        const xx = tx + 0.5 - dx,
          yy = ty + 0.5 - dy
        const u0 = xx * c - yy * s,
          v0 = xx * s + yy * c
        const sx = (turns === 0 ? u0 : turns === 1 ? v0 : turns === 2 ? W - u0 : H - v0) - 0.5
        const sy = (turns === 0 ? v0 : turns === 1 ? W - u0 : turns === 2 ? H - v0 : u0) - 0.5
        if (!cache) return sample(sx, sy, out, i)
        sample(sx, sy, cache, j)
      }
      for (let k = 0; k < 4; k++) out[i + k] = cache[j + k]
      return out
    }
  }
}
export function rotatedPattern(pattern, scale, angle, ox, oy) {
  const key = scale + '/' + angle
  let last = rotated.get(pattern)
  if (last?.key !== key) {
    last = { key, sample: transform(pattern, scale, angle) }
    rotated.set(pattern, last)
  }
  return last.sample(ox, oy)
}
