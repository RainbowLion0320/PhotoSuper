// For an outside stroke the cached layer first partitions the *pixel*
// into a path and its complement. It then clips that pair to the expanded
// silhouette. Recover its possible byte range from this pixel's own
// straight layer color and alpha, never from a flattened preview.
function silhouette(src, i, ink, stroke, area, opacity) {
  const local = Math.round(area * opacity / 255)
  const weight = 255 - area + local
  const a = Math.round(src[i + 3] * 255)
  if (!a || a > weight) return
  const mix = Math.round(255 * local / weight)
  for (let k = 0; k < 3; k++) {
    const color = Math.round(mix * ink[k] + (255 - mix) * stroke[k])
    if (Math.round(src[i + k] * 255) !== color) return
  }
  const first = Math.ceil((a - 0.5) * 255 / weight)
  const last = Math.ceil((a + 0.5) * 255 / weight) - 1
  if (first <= 255 && last >= area) return { first, last, local, a }
}

// Two adjacent samples containing only the border and a clear diagonal
// locate a small triangular cut in this pixel. Intersect a straight line
// with the two unit squares. In the steeper case both overlaps are
// triangles, otherwise the larger one is a trapezoid. Units are square
// roots of coverage bytes. The estimate is used only to disambiguate one
// subpixel when the original straight color AND alpha support that choice.
export function cornerCoverage(image, x, y, border) {
  const { width, height, data } = image
  if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1) return
  const i = 4 * (y * width + x)
  function sample(j) {
    for (let k = 0; k < 3; k++) if (data[j + k] !== Math.round(255 * border[k])) return 0
    return data[j + 3]
  }
  let result
  for (const dx of [-4, 4]) {
    const left = sample(i + dx)
    if (!left || left === 255) continue
    for (const dy of [-4 * width, 4 * width]) {
      if (data[i + dx + dy + 3]) continue
      const top = sample(i + dy)
      if (!top || top + left >= 255) continue
      if (result !== undefined) return
      const a = Math.min(left, top), b = Math.max(left, top)
      const u = Math.sqrt(a), v = Math.sqrt(b)
      let half = (Math.sqrt(510 + (v - u) ** 2) - (v - u)) / 2
      if (half < v) half = (u + Math.sqrt(a + 3 * (255 - b))) / 3
      result = 255 - Math.round(Math.max(0, half - u) ** 2)
    }
  }
  return result
}

export function insetUnchanged(src, i, paint, edge, initial, current, contour) {
  if (255 - contour !== 1 || edge >= contour) return false
  const area = Math.round((contour - edge) * 255 / contour)
  const { ink, border } = paint
  const input = silhouette(src, i, ink, border, area, initial)
  if (!input || contour < input.first || contour > input.last) return false
  const output = silhouette(src, i, ink, border, area, current)
  return !!output && contour >= output.first && contour <= output.last
}

// Older shapes with independent layer and document dithers can have
// partially transparent ink AND a partially covered outer contour.
// Work with their absolute areas. Multiplying the rounded straight color
// back by alpha here can silently move one pixel level into the stroke.
export function splitDitheredEdge(src, i, paint, area, initial, current, contour) {
  const { ink, border } = paint
  const shape = silhouette(src, i, ink, border, area, initial)
  if (!shape || shape.first !== shape.last || shape.first >= 255) return false
  let edge = shape.first - area
  if (!shape.local || edge <= 0 || shape.local + edge !== shape.a) return false
  if (current !== initial && contour > area && Math.abs(contour - shape.first) === 1) {
    // At the second phase the same two cached bytes can also describe
    // an adjacent subpixel partition. Resolve it from the flanking edge.
    const alternative = area + contour - shape.first
    const other = silhouette(src, i, ink, border, alternative, initial)
    if (other && other.local === shape.local && other.first === contour && other.last === contour)
      edge = contour - area
  }
  const alpha = edge + Math.round(area * current / 255)
  apply(src, i, ink, border, alpha, alpha ? Math.round(255 * edge / alpha) : 0)
  return true
}

function apply(src, i, ink, stroke, alpha, ratio) {
  src[i + 3] = alpha / 255
  for (let k = 0; k < 3; k++)
    src[i + k] = Math.round(ink[k] * (255 - ratio) + stroke[k] * ratio) / 255
}

// The newer renderer computes shares *inside* the expanded contour.
// With an unrecorded dither either adjacent opacity may have been used.
// Change an edge only when every admissible combination predicts the
// same paint, including its straight color before premultiplication.
export function resolveOuterEdge(src, i, ink, stroke, area, low, high, geometry) {
  let alpha, ratio
  for (let level = low; level <= high; level++) {
    const range = silhouette(src, i, ink, stroke, area, level)
    if (!range) continue
    const { first, last } = range
    const shape = first === last ? first : geometry
    if (shape == null || shape < area || shape < first || shape > last || shape >= 255) return
    const border = Math.round(255 * (shape - area) / shape)
    const total = border + Math.round((255 - border) * level / 255)
    const a = Math.round(shape * total / 255)
    const edge = total ? Math.round(255 * border / total) : 0
    if (alpha !== undefined && (alpha !== a || ratio !== edge)) return
    alpha = a
    ratio = edge
  }
  if (alpha !== undefined) apply(src, i, ink, stroke, alpha, ratio)
}
