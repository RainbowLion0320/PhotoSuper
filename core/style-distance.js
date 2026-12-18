// Weighted chamfer distance for Photoshop-style frames. A one-pixel
// antialiased contour starts at its coverage deficit. The 5x5 mask also
// considers (2,1) steps, keeping wide corners consistent across tiles.
function sweep(a, w, h, reverse, diagonal, slant, step = 1) {
  const sign = reverse ? -1 : 1,
    stride = w * sign
  for (let y = 0, i = reverse ? a.length - 1 : 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += sign) {
      let d = a[i]
      if (d <= step) continue
      if (x) d = Math.min(d, a[i - sign] + step)
      if (y) {
        const j = i - stride
        d = Math.min(d, a[j] + step)
        if (x) d = Math.min(d, a[j - sign] + diagonal)
        if (x + 1 < w) d = Math.min(d, a[j + sign] + diagonal)
        if (x > 1) d = Math.min(d, a[j - 2 * sign] + slant)
        if (x + 2 < w) d = Math.min(d, a[j + 2 * sign] + slant)
        if (y > 1) {
          if (x) d = Math.min(d, a[j - stride - sign] + slant)
          if (x + 1 < w) d = Math.min(d, a[j - stride + sign] + slant)
        }
      }
      a[i] = d
    }
  }
}

export function frameDistance(alpha, w, h, invert = false, fixed = false, softSpan = 0) {
  const d = new Float32Array(alpha.length)
  for (let i = 0; i < d.length; i++) {
    let gap = invert ? alpha[i] : 1 - alpha[i]
    if (softSpan) gap = Math.max(0, (gap - 0.5) * softSpan)
    d[i] = gap >= 1 ? Infinity : gap
  }
  // A fixed-point approximation for the spread transfer keeps repeated
  // diagonal steps from moving a hard edge by several alpha values.
  const weight = (v) => (fixed ? Math.floor(v * 4096) / 4096 : v)
  const diagonal = weight(Math.SQRT2),
    slant = weight(Math.sqrt(5))
  sweep(d, w, h, false, diagonal, slant)
  sweep(d, w, h, true, diagonal, slant)
  return d
}

export function frameCoverage(alpha, w, h, size, fixed = false) {
  if (!size) return alpha
  const shrink = size < 0
  const r = Math.abs(size),
    d = frameDistance(alpha, w, h, shrink, fixed)
  for (let i = 0; i < d.length; i++) {
    const value = Math.max(0, Math.min(1, 1 + r - d[i]))
    d[i] = shrink ? 1 - value : value
  }
  return d
}

// Native frame strokes use a 255 * 256 distance field. The axial,
// diagonal and (2,1) costs are truncated independently before propagation.
// Centered frames split that field in two, retaining half-pixel widths.
// This matters even at a straight edge. A 44 px stroke extends 6/255
// into the next pixel, and rounding each corner differently is visible.
function fixedDistance(alpha, w, h, span, shrink = false, center = false, legacy = false) {
  const step = Math.max(1, Math.floor(65280 / span))
  // Older raster strokes truncate the reciprocal before applying it
  // to edge coverage. Quantizing the final distance instead misses a
  // level on partially transparent pixels at spans such as 3 and 5.
  // The CS-era inward vector edge is on the coarser 12-bit spread
  // grid. Round its distance up when entering the 8.8 mask. This
  // emulates the older coverage transition on the 17-by-5 path grid.
  // The 2020-era outer raster edge agrees with a rounded reciprocal
  // (17 fractional bits on the 8.8 increment). Current Photoshop
  // rounds the distance scale, the per-byte increment and its product
  // separately to float32. A double product can cross an integer tie.
  const f = Math.fround
  const increment = !legacy ? f(f(65280 / span) / 255)
    : legacy === 'rounded' ? Math.round(33554432 / span) / 131072
    : shrink ? Math.floor(4096 / span) / 16 : Math.floor(65536 / span) / 256
  const offset = (n) => Math.floor(legacy ? n * increment : f(n * increment))
  const d = new Float32Array(alpha.length)
  for (let i = 0; i < d.length; i++) {
    const source = Math.round(alpha[i] * 255)
    const gap = shrink ? source : 255 - source
    // Both halves of a center stroke share one quantized edge.
    if (gap >= 255) d[i] = Infinity
    else if (!gap) d[i] = 0
    else if (shrink && center) d[i] = step - offset(255 - source)
    // The 2020 masked-vector samples show one-sided ties. Approximate
    // their ramp as a percentage of the remaining 8.8 coverage, then
    // subtract from the first full step before truncating. Collapsing
    // the factors changes the last bit at those integer boundaries.
    else if (shrink && legacy === 'percent')
      d[i] = Math.floor(65280 / span - ((255 - source) * 256 / 100) * (100 / span))
    else d[i] = legacy && shrink ? Math.ceil(gap * increment) : offset(gap)
  }
  const diagonal = Math.floor((65280 * Math.SQRT2) / span),
    slant = Math.floor((65280 * Math.sqrt(5)) / span)
  sweep(d, w, h, false, diagonal, slant, step)
  sweep(d, w, h, true, diagonal, slant, step)
  return { d, step }
}
export function strokeCoverage(alpha, w, h, size, center = false, bands, legacy = false) {
  if (!size) return alpha
  const shrink = size < 0
  const scale = center ? 2 : 1
  const extent = 65280 / scale
  const span = (Math.abs(size) + 1) * scale
  const { d, step } = fixedDistance(alpha, w, h, span, shrink, center, legacy)
  for (let i = 0; i < d.length; i++) {
    if (bands) {
      // A shape burst uses the high byte of the very same distance
      // field as the frame. The two halves of a centered stroke meet
      // half a step apart, including at a partially covered seed.
      if (!center) {
        const band = Math.min(255, Math.floor(d[i] / 256))
        bands[i] = shrink ? band : 255 - band
      } else if (shrink === (alpha[i] >= 0.5)) {
        const offset = shrink ? step - d[i] : d[i]
        bands[i] = 255 - Math.max(0, Math.min(255, Math.floor((extent + offset) / 256)))
      }
    }
    const amount = Math.max(0, Math.min(255, Math.ceil(((extent - d[i]) * 255) / step)))
    d[i] = (shrink ? 255 - amount : amount) / 255
  }
  return d
}

// Both sides of a chiseled edge contribute to the normal at the rim.
// Hard joins the two ramps continuously. Soft leaves one extra step.
export function chiselHeight(a, w, h, radius, soft) {
  const half = radius + 1
  const span = soft ? half * 2 : 0
  const outside = frameDistance(a, w, h, false, false, span)
  const inside = frameDistance(a, w, h, true, false, span)
  for (let i = 0; i < a.length; i++) {
    const d = soft ? inside[i] - outside[i] : a[i] >= 0.5 ? inside[i] : 1 - outside[i]
    a[i] = Math.max(0, Math.min(1, 0.5 + d / (2 * half)))
  }
}

// A symmetric tent has weights (size - abs(k)) / size^2, including
// even widths. Advance the left and right sums independently. This
// keeps the last row and column symmetric when padding is limited.
function triangular(a, b, n, lines, stride, cross, size, fixed = false) {
  const scale = 1 / (size * size)
  for (let row = 0, base = 0; row < lines; row++, base += cross) {
    let left = a[base],
      right = 0,
      sum = size * left
    for (let j = 1; j <= size && j < n; j++) {
      const v = a[base + j * stride]
      right += v
      sum += v * (size - j)
    }
    for (let x = 0, i = base; x < n; x++, i += stride) {
      b[i] = fixed
        ? Math.floor(sum / (size * size) + (size > 50 ? 0.5 : 0))
        : Math.max(0, Math.min(1, sum * scale))
      sum += right - left
      const next = x + 1 < n ? a[i + stride] : 0
      left += next - (x + 1 >= size ? a[i - (size - 1) * stride] : 0)
      right += (x + 1 + size < n ? a[i + (size + 1) * stride] : 0) - next
    }
  }
}

export function styleBlur(a, w, h, size) {
  if (size <= 1 || !w || !h) return a
  const b = new Float32Array(a.length)
  triangular(a, b, w, h, 1, w, size)
  triangular(b, a, h, w, w, 1, size)
  return a
}
export { styleBlur as bevelHeight }

// Glow contours work on 8.8 fixed-point coverage. Keeping the integer
// samples between the two passes avoids moving steep gradient boundaries.
// Blur the silhouette before taking the complement for an inner glow.
export function glowField(alpha, w, h, width, spread, inner, precise, aa) {
  let a = spread ? strokeCoverage(alpha, w, h, spread) : alpha
  if (width > 0 && precise) {
    const span = 2 * (width + 1)
    const { d, step } = fixedDistance(a, w, h, span)
    // The precise profile crosses its midpoint at the expanded edge.
    // On the fully covered side continue towards the nearest gap.
    const inside = (spread || aa) && fixedDistance(a, w, h, span, true, true).d
    for (let i = 0; i < d.length; i++)
      d[i] = inside && a[i] === 1 ? Math.min(65280, 32640 + inside[i] - step) : Math.max(0, 32640 - d[i])
    return d
  }
  for (let i = 0; i < a.length; i++) a[i] = 256 * Math.round(a[i] * 255)
  if (width > 0) {
    const size = Math.max(2, width)
    const b = new Float32Array(a.length)
    if (inner) for (let i = 0; i < a.length; i++) a[i] = 65280 - a[i]
    triangular(a, b, w, h, 1, w, size, true)
    triangular(b, a, h, w, w, 1, size, true)
    if (inner) for (let i = 0; i < a.length; i++) a[i] = 65280 - a[i]
  }
  return a
}
