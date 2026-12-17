// Compare screen-referred RGBA before any resizing. For each channel the
// largest composited error over arbitrary backgrounds is one of the two
// endpoints, black and white. Compare premultiplied values at byte precision.
export function differencePixels(a, b, stats = { count: 0, peak: 0 }) {
  for (let i = 0; i < a.length; i += 4) {
    const u = a[i + 3],
      v = b[i + 3]
    if (!u && !v) {
      a[i] = a[i + 1] = a[i + 2] = 0
      continue
    }
    let peak = 0
    for (let k = 0; k < 3; k++) {
      const q = Math.round((a[i + k] * u) / 255) - Math.round((b[i + k] * v) / 255)
      const delta = Math.max(Math.abs(q), Math.abs(q - u + v))
      a[i + k] = delta
      if (delta > peak) peak = delta
    }
    a[i + 3] = 255
    if (peak) {
      stats.count++
      if (stats.peak < peak) stats.peak = peak
    }
  }
  return stats
}
export function drawDifference(ctx, src, other, rect, x, y, w, h) {
  const a = src.getContext('2d'),
    b = other.getContext('2d')
  const z = w / src.width
  const tile = document.createElement('canvas')
  const stats = { peak: 0, count: 0 }
  const left = Math.max(0, Math.floor(-x / z))
  const top = Math.max(0, Math.floor(-y / z))
  const right = Math.min(src.width, Math.ceil((rect.width - x) / z))
  const bottom = Math.min(src.height, Math.ceil((rect.height - y) / z))
  // Bound scratch storage even for a 40 MP document. Read native samples
  // once per tile. Display filtering never participates in the counters.
  for (let j = top; j < bottom; j += 1024)
    for (let i = left; i < right; i += 1024) {
      tile.width = Math.min(right - i, 1024)
      tile.height = Math.min(bottom - j, 1024)
      const image = a.getImageData(i, j, tile.width, tile.height)
      differencePixels(image.data, b.getImageData(i, j, tile.width, tile.height).data, stats)
      tile.getContext('2d').putImageData(image, 0, 0)
      ctx.drawImage(tile, x + i * z, y + j * z, tile.width * z, tile.height * z)
    }
  tile.width = tile.height = 1
  return stats
}
