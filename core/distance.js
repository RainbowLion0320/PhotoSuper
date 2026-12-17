// Squared Euclidean distance to the closest seed in a binary plane.
// Each row and column is the lower envelope of translated parabolas.
function sweep(a, offset, stride, n, pivots, edges, src, labels, backup) {
  let count = 0
  for (let x = 0; x < n; x++) {
    if (labels) backup[x] = labels[offset + x * stride]
    const v = (src[x] = a[offset + x * stride])
    if (v === Infinity) continue
    let u = -Infinity
    while (count) {
      const j = pivots[count - 1]
      u = (v - src[j] + (x - j) * (x + j)) / (2 * (x - j))
      if (u > edges[count - 1]) break
      count--
    }
    pivots[count] = x
    edges[count] = count ? u : -Infinity
    count++
  }
  if (!count) return
  let k = 0
  for (let x = 0; x < n; x++) {
    while (k < count - 1 && edges[k + 1] < x) k++
    const j = pivots[k]
    a[offset + x * stride] = src[j] + (x - j) ** 2
    if (labels) labels[offset + x * stride] = backup[j]
  }
}
function nearest(d, w, h, labels) {
  const backup = labels && new Int32Array(Math.max(w, h))
  const n = Math.max(w, h),
    pivots = new Int32Array(n),
    edges = new Float64Array(n),
    src = new Float32Array(n)
  for (let y = 0; y < h; y++) sweep(d, y * w, 1, w, pivots, edges, src, labels, backup)
  for (let x = 0; x < w; x++) sweep(d, x, w, h, pivots, edges, src, labels, backup)
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i])
  return d
}
export function distancePlane(a, w, h, invert = false, threshold = 0.5) {
  const d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = a[i] >= threshold !== invert ? 0 : Infinity
  return nearest(d, w, h)
}

// Unlike the binary transform this field also measures the unfilled
// fraction of the nearest covered pixel at a feathered boundary.
export function coverageDistance(a, w, h) {
  const labels = new Int32Array(a.length)
  const d = new Float32Array(a.length)
  for (let i = 0; i < a.length; i++) {
    d[i] = a[i] > 0 ? 0 : Infinity
    labels[i] = i
  }
  nearest(d, w, h, labels)
  for (let i = 0; i < d.length; i++) d[i] += 1 - a[labels[i]]
  return d
}
// Subpixel stroke coverage. A partly covered sample contributes just as
// much at the nominal stroke radius. For an isolated seed with alpha a,
// sqrt(r² + penalty) = r + (1-a). Full seeds retain their Euclidean distance.
export function expandCoverage(a, w, h, size) {
  if (!size) return a
  const shrink = size < 0,
    r = Math.abs(size)
  const d = new Float32Array(a.length)
  for (let i = 0; i < d.length; i++) {
    const gap = shrink ? a[i] : 1 - a[i]
    d[i] = gap >= 1 ? Infinity : gap * (2 * r + gap)
  }
  nearest(d, w, h)
  for (let i = 0; i < d.length; i++) {
    const v = Math.max(0, Math.min(1, 1 + r - d[i]))
    d[i] = shrink ? Math.min(a[i], 1 - v) : Math.max(a[i], v)
  }
  return d
}
export function growPlane(a, w, h, size) {
  if (!size) return a
  const shrink = size < 0
  const d = distancePlane(a, w, h, shrink)
  for (let i = 0; i < d.length; i++) {
    const v = Math.max(0, Math.min(1, 1 + Math.abs(size) - d[i]))
    d[i] = shrink ? Math.min(a[i], 1 - v) : Math.max(a[i], v)
  }
  return d
}
