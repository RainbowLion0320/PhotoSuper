import { check, dimensions } from './surface.js'
import { imageBounds, enclosingBounds } from './geometry-plan.js'
import { readChannel, maskPlane } from './planes.js'

// Largest covered rectangle, using a monotone histogram stack on each
// scanline. A union removes panorama borders, an intersection gives the
// common field of view of a registered focus or exposure stack.
export function largestRectangle(covered, w, h) {
  const columns = new Int32Array(w + 1),
    stack = new Int32Array(w + 1)
  let best = 0,
    area
  for (let j = 0, p = 0; j < h; j++) {
    let top = -1
    for (let i = 0; i <= w; i++) {
      const height = (columns[i] = i < w && covered[p++] ? columns[i] + 1 : 0)
      while (top >= 0 && columns[stack[top]] > height) {
        const tall = columns[stack[top--]]
        const x = top < 0 ? 0 : stack[top] + 1,
          size = tall * (i - x)
        if (size > best) {
          best = size
          area = { x, y: j - tall + 1, width: i - x, height: tall }
        }
      }
      stack[++top] = i
    }
  }
  return area
}
export function rectangularCoverage(layers, common = false, cutoff = 248) {
  const bounds = layers.map((l) => imageBounds(l))
  const { left, top, right, bottom } = common
    ? {
        left: Math.max(...bounds.map((b) => b.left)),
        right: Math.min(...bounds.map((b) => b.right)),
        top: Math.max(...bounds.map((b) => b.top)),
        bottom: Math.min(...bounds.map((b) => b.bottom)),
      }
    : enclosingBounds(bounds)
  const w = right - left,
    h = bottom - top
  check(w > 0 && h > 0, '所选图层无公共区域')
  dimensions(w, h)
  const data = new Uint8Array(w * h)
  if (common) data.fill(1)
  for (const l of layers) {
    const x0 = Math.max(l.left, left),
      x1 = Math.min(l.left + l.canvas.width, right)
    const y0 = Math.max(l.top, top),
      y1 = Math.min(l.top + l.canvas.height, bottom)
    for (let y = y0; y < y1; y += 128) {
      const rows = Math.min(y1 - y, 128)
      const box = { x: x0, y, w: x1 - x0, h: rows }
      const a = readChannel(l.canvas, l.left, l.top, box, 3)
      const m = maskPlane(l, box)
      let i = 0
      for (let j = y; j < y + rows; j++)
        for (let x = x0, p = (j - top) * w + x0 - left; x < x1; x++, p++, i++) {
          const full = a[i] * (m ? m[i] : 1) * 255 >= cutoff - 1e-5
          if (common) {
            if (!full) data[p] = 0
          } else if (full) data[p] = 1
        }
    }
  }
  const area = largestRectangle(data, w, h)
  check(area, '没有符合要求的完整覆盖区域')
  return { ...area, x: left + area.x, y: top + area.y }
}
