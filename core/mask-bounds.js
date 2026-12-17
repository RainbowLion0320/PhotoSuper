// Share the visible bounds of immutable mask surfaces. A native high-depth
// document can pad a 16-bit mask to the full page. Alignment still uses the
// painted rectangle, including coverage too faint for the 8-bit preview.
import { boxFor } from './planes.js'
import { straightData, capturedData } from './precision.js'

const maskExtents = new WeakMap()

export function straightSamples(c) {
  return straightData(c)?.data || capturedData(c)?.data
}
export function rowReader(c) {
  const raw = straightSamples(c)
  if (raw) return (y, h) => raw.subarray(y * c.width * 4, (y + h) * c.width * 4)
  const g = c.getContext('2d')
  return (y, h) => g.getImageData(0, y, c.width, h).data
}
export function maskExtent(c) {
  if (maskExtents.has(c)) return maskExtents.get(c)
  const { width, height } = c
  if (!c.getContext) return boxFor(0, 0, width, height)
  let left = width,
    right = -1,
    top = height,
    bottom = -1
  const rows = Math.max(1, Math.floor(262144 / width)),
    read = rowReader(c)
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y),
      data = read(y, h)
    for (let j = 0; j < h; j++) {
      const start = j * width * 4,
        end = start + width * 4
      let i = start
      while (i < end && data[i] === 0) i += 4
      if (i === end) continue
      let k = end - 4
      while (k > i && data[k] === 0) k -= 4
      left = Math.min(left, (i - start) >> 2)
      right = Math.max(right, (k - start) >> 2)
      top = Math.min(top, j + y)
      bottom = j + y
    }
  }
  const b = right === -1 ? null : boxFor(left, top, right - left + 1, bottom - top + 1)
  maskExtents.set(c, b)
  return b
}

export function visibleMaskBox(m) {
  const b = maskExtent(m.canvas)
  if (!b) return null
  return boxFor((m.left || 0) + b.x, (m.top || 0) + b.y, b.w, b.h)
}
