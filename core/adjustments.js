// The PSD "curv" block stores the RGB master at channel zero. ag-psd
// serializes the wire order (output, input) from named { input, output } pairs.
const identity = [
  [0, 0],
  [255, 255],
]
const invert = Uint8Array.from({ length: 256 }, (_, x) => 255 - x)
const byte = (n) => Number.isInteger(n) && n >= 0 && n <= 255

function valid(points) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 19) return false
  let previous = -1
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !byte(p[0]) || !byte(p[1]) || p[0] <= previous) return false
    previous = p[0]
  }
  return true
}

function validate(points) {
  if (!valid(points))
    throw new Error('曲线需要 2 到 19 个 [输入, 输出] 控制点，坐标为 0 到 255 的整数，输入值必须递增')
}

export function makeAdjustment(kind, points = identity) {
  if (kind === 'invert') return { type: 'invert' }
  if (kind !== 'curves') throw new Error('不支持的调整类型')
  validate(points)
  return { type: 'curves', channels: [points.map(([input, output]) => ({ input, output }))] }
}

// Pencil maps, per-channel adjustments and malformed records must not be
// mistaken for an editable master curve. Return independent UI coordinates.
export function adjustmentPoints(adjustment) {
  const channels = adjustment?.channels
  if (adjustment?.type !== 'curves' || adjustment.values != null || !Array.isArray(channels)) return null
  if (!Array.isArray(channels[0]) || channels[0].length > 19) return null
  if (channels.some((ch, i) => i > 0 && ch != null && (!Array.isArray(ch) || ch.length))) return null
  const points = channels[0].map((p) => [p?.input, p?.output])
  return valid(points) ? points : null
}

// Preview with a natural cubic spline. Keep the input points (not a flattened
// lookup table) in the PSD so Photoshop can perform its own interpolation.
export function splineSecondDerivatives(points) {
  const n = points.length
  const second = new Float64Array(n)
  const upper = new Float64Array(n)
  // Solve for the second derivative at each control point. Natural boundary
  // conditions leave the two outside derivatives equal to zero.
  for (let i = 1; i < n - 1; i++) {
    const [x0, y0] = points[i - 1],
      [x, y] = points[i],
      [x1, y1] = points[i + 1]
    const a = x - x0,
      b = x1 - x
    const divisor = 2 * (a + b) - a * upper[i - 1]
    upper[i] = b / divisor
    second[i] = (6 * ((y1 - y) / b - (y - y0) / a) - a * second[i - 1]) / divisor
  }
  for (let i = n - 2; i > 0; i--) second[i] -= upper[i] * second[i + 1]

  return second
}
export function curveLUT(points) {
  validate(points)
  const n = points.length,
    second = splineSecondDerivatives(points)
  const lut = new Uint8Array(256)
  lut.fill(points[0][1], 0, points[0][0])
  lut.fill(points[n - 1][1], points[n - 1][0])
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i],
      [x1, y1] = points[i + 1]
    const width = x1 - x0
    // Evaluate the natural cubic in Hermite form. A straight
    // segment is evaluated by the same basis as a curved segment.
    const slope = (y1 - y0) / width
    const left = (slope - (2 * second[i] + second[i + 1]) * width / 6) * width
    const right = (slope + (2 * second[i + 1] + second[i]) * width / 6) * width
    for (let x = x0; x < x1; x++) {
      const a = (x1 - x) / width,
        b = (x - x0) / width
      const start = a * a * (y0 * (3 - 2 * a) + b * left)
      const end = b * b * (y1 * (3 - 2 * b) - a * right)
      lut[x] = Math.max(0, Math.min(255, Math.round(start + end)))
    }
  }
  return lut
}

/** Apply only to the current composite, never to an individual layer's source.
 * Returns false for adjustments this renderer cannot interpret. */
export function adjustComposite(canvas, adjustment, opacity = 1) {
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
    throw new Error('调整图层不透明度应为 0 到 1 的数值')
  const points = adjustmentPoints(adjustment)
  const lut = adjustment?.type === 'invert' ? invert : points ? curveLUT(points) : null
  if (!lut) return false
  if (!opacity || !canvas.width || !canvas.height) return true
  const table = opacity === 1 ? lut : lut.map((v, x) => Math.round(x + opacity * (v - x)))
  if (table.every((v, x) => v === x)) return true
  const ctx = canvas.getContext('2d')
  // Bound temporary memory even when an adjustment spans a high-resolution PSD.
  const rows = Math.max(1, Math.floor(1048576 / canvas.width))
  for (let y = 0; y < canvas.height; y += rows) {
    const image = ctx.getImageData(0, y, canvas.width, Math.min(rows, canvas.height - y))
    const data = image.data
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue
      data[i] = table[data[i]]
      data[i + 1] = table[data[i + 1]]
      data[i + 2] = table[data[i + 2]]
    }
    ctx.putImageData(image, 0, y)
  }
  return true
}
