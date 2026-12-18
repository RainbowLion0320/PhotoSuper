// Separable coverage kernels measured from synthetic masks, independently
// of the image filter / layer style blurs. Radius is always in document px.
// Only the coverage is sampled, never the saved floating point parameter.

// Through 2 px the kernel is symmetric and all taps are multiples of 1/256.
// The near tap rises, falls, then the outer taps take over. The breakpoints
// below are in hundredths of a pixel. The center preserves constant masks.
const near = [
  1, 3, 5, 7, 9, 12, 15, 18, 21, 24, 27, 29, 32, 34, 36, 38, 40, 41, 43, 44, 45, 46, 47, 48, 49, 50,
]
const up = [43, 44, 46, 48, 50, 53, 56, 59, 64, 70]
const down = [103, 112, 119, 125, 131, 137, 142, 148, 153, 159, 164, 170, 176, 181, 187, 193, 200]
const outer = [
  [
    51, 55, 59, 62, 65, 68, 70, 73, 75, 78, 80, 83, 86, 88, 91, 94, 96, 99, 102, 106, 109, 113, 116, 120, 125,
    130, 136, 143, 151, 163,
  ],
  [88, 98, 106, 112, 118, 124, 130, 135, 141, 147, 153, 159, 165, 172, 180, 189, 199],
  [128, 143, 155, 166, 176, 185, 195],
  [169, 190],
]
function small(radius) {
  const n = Math.round(radius * 100)
  if (n < 16) return []
  function count(levels) {
    let i = 0
    while (i < levels.length && n >= levels[i]) i++
    return i
  }
  const taps = [near[n - 16] ?? 50 + count(up) - count(down)]
  for (const band of outer) {
    const v = count(band)
    if (!v) break
    taps.push(v)
  }
  return taps
}

// One uniform box of radius k has variance k*(k+1)/3. Distribute the
// measured variance among three neighboring integer boxes, then use
// narrow boxes for the remainder. Truncate before evaluating thresholds
// (e.g. 3.4 px is just below the next integral variance step).
function boxes(radius) {
  const r = Math.floor(Math.min(1000, radius) * 65536) / 65536
  const m = Math.floor(3 * r),
    k = Math.floor(m / 3),
    cost = Math.floor(m * r)
  const widths = [k, m % 3 >= 1 ? k : k - 1, m % 3 === 2 || cost >= 3 * k * (k + 1) ? k : k - 1]
  let rest = cost
  for (const w of widths) rest -= w * (w + 1)
  while (rest >= 2) {
    const w = Math.floor((Math.sqrt(4 * rest + 1) - 1) / 2)
    widths.push(w)
    rest -= w * (w + 1)
  }
  return widths
}
export function featherKernel(radius, vectorReader) {
  if (!Number.isFinite(radius) || radius <= 0) return { reach: 0 }
  // CC 2017's two-pixel vector feather has a sixth nonzero tap.
  // Its edge ramp (1, 4, 12, 29, 60, 104) differs from both CS5
  // and current Photoshop. Pixel masks retain the ordinary kernel.
  if (radius === 2 && vectorReader === 'Adobe Photoshop CC 2017')
    return { taps: [44, 31, 17, 8, 3, 1], reach: 6 }
  if (radius <= 2) {
    const taps = small(radius)
    return { taps, reach: taps.length }
  }
  const widths = boxes(radius)
  return { widths, reach: widths.reduce((a, b) => a + b, 0) }
}
export const featherReach = (radius, vectorReader) => featherKernel(radius, vectorReader).reach

export function convolveMask(a, b, w, h, taps, byte = false) {
  const m = taps.length
  const center = 256 - 2 * taps.reduce((x, y) => x + y, 0)
  // Only interior samples survive the final crop. All edge pixels
  // necessary for both passes have already been read in document space.
  for (let y = 0; y < h; y++) {
    for (let i = y * w + m, end = (y + 1) * w - m; i < end; i++) {
      let v = a[i] * center
      for (let j = 1; j <= m; j++) v += (a[i - j] + a[i + j]) * taps[j - 1]
      b[i] = byte ? Math.round(v / 256) : v / 256
    }
  }
  for (let i = m * w; i < (h - m) * w; i++) {
    let v = b[i] * center
    for (let j = 1; j <= m; j++) v += (b[i - j * w] + b[i + j * w]) * taps[j - 1]
    a[i] = byte ? Math.round(v / 256) : v / 256
  }
}
