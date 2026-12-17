// Project each cell of a grid centered on the filter canvas. The texture,
// solid face and pyramid use different end points. Keep original alpha,
// even where the projected texture takes its color from outside the object.
import { nearestVisible } from './filter-lattice.js'

// Each side and the front are bounded by straight edges. Integrate an
// edge over one pixel row instead of repeatedly stamping offset squares.
function area(x, d) {
  if (x >= 1 - 1e-8) return 1
  if (x + d <= 1e-8) return 0
  if (!d) return x
  const l = Math.max(0, x),
    r = Math.min(1, x + d)
  return ((r * r - l * l) * 0.5 + Math.max(0, x + d - 1)) / d
}
const newEdge = () => ({ low: 0, high: 0, width: 0, first: -Infinity, value: 0 })
function flat(edge, x) {
  edge.low = edge.high = x
  edge.width = 0
  edge.first = -Infinity
  return edge
}
function cut(edge, x, b, y, z, row, legacy) {
  if (x === b) return flat(edge, x)
  if (y > z) {
    let tmp = y
    y = z
    z = tmp
    tmp = x
    x = b
    b = tmp
  }
  const slope = (b - x) / (z - y),
    d = Math.abs(slope),
    start = slope * (row - y)
  const low = x + start + Math.min(0, slope)
  edge.low = low
  edge.high = low + d
  edge.width = d
  edge.first = -Infinity
  // On modern 8-bit controls the first two subpixel contributions share
  // a slot when an edge first crosses an integer column in the same row.
  // Keep the separate contributions used in the older CS6 composites.
  if (!legacy && Math.abs(start) < 1 - 1e-8 && Math.abs(start) + d > 1 + 1e-8) {
    const first = slope > 0 ? x : x - 2
    if (low + 0.5 * d >= first + 1 - 1e-8) {
      edge.first = first
      edge.value = Math.max(0, area(low - first, d) + area(low - first - 1, d) - 1)
    }
  }
  return edge
}
function span(edge, x) {
  if (x === edge.first) return edge.value
  if (x === edge.first + 1) return edge.high > x + 1 + 1e-8 ? 1 : 0
  return area(edge.low - x, edge.width)
}
function mix(a, b, t, byte) {
  if (t >= 1 - 1e-8) return b
  if (t <= 1e-8) return a
  if (!byte) return a + t * (b - a)
  const n = Math.round(t * 255)
  return Math.floor((((255 - n) * a + n * b) * 255) / 256 + 1e-5) / 255
}
const sample8 = (x) => Math.min(255, Math.max(0, Math.floor(x * 255 + 1e-5)))
function color(out, r, g, b, scale, byte) {
  out[0] = byte ? sample8(r * scale) / 255 : r * scale
  out[1] = byte ? sample8(g * scale) / 255 : g * scale
  out[2] = byte ? sample8(b * scale) / 255 : b * scale
}
const keep = (x) => x
const shaded8 = (x) => sample8(x) / 255

export function extrude(src, w, h, f, depth = 8, legacy = false) {
  const n = Math.max(2, Math.round(f.size)),
    cx = w >> 1,
    cy = h >> 1
  const nx = Math.ceil(cx / n),
    ny = Math.ceil(cy / n)
  const cols = nx + Math.ceil((w - cx) / n),
    rows = ny + Math.ceil((h - cy) / n)
  const map = nearestVisible(src, w, h)
  const out = src.slice()
  if (map && map[0] < 0) return out
  const pyramid = f.type === 'pyramids',
    solid = f.solidFrontFaces,
    random = f.depthMode === 'random'
  const byte = depth === 8,
    shade = byte ? shaded8 : keep
  const left = newEdge(),
    right = newEdge(),
    outerLeft = newEdge(),
    outerRight = newEdge()
  const leftColor = [],
    rightColor = [],
    topColor = [],
    bottomColor = [],
    frontColor = []
  function outer(edge, x, u, y, t, k, j) {
    if (j < y) return cut(edge, x, u, y, t, j, legacy)
    if (j >= y + n) return cut(edge, x, u, y + n, k, j, legacy)
    return flat(edge, x)
  }
  // Build the outline first only for dense grids or long extrusions.
  // While walking toward the background we can exclude a row if every
  // pixel it might touch is already fully covered by nearer solids.
  // Keep boundary pixels whenever there is even partial transparency.
  const dense = (Math.max(w, h) * f.depth) / n > 1200 && cols * rows > 1000
  const firstRow = dense ? new Uint16Array(cols * rows).fill(h) : null
  const lastRow = dense ? new Uint16Array(cols * rows) : null
  const counts = dense ? new Uint16Array(h) : null
  const done = dense ? new Uint8Array(w * h) : null
  const levels = dense ? new Uint8Array(cols * rows) : null
  let seed = f.randomSeed | 0
  function draw(x, y, value, fromY, toY, probe = -1) {
    const l = Math.max(0, x),
      top = Math.max(0, y),
      end = Math.min(w, x + n),
      bottom = Math.min(h, y + n)
    if (f.maskIncompleteBlocks && (l !== x || top !== y || end !== x + n || bottom !== y + n)) return
    let red = 0,
      green = 0,
      blue = 0
    if (probe < 0 || !random) {
      for (let j = top; j < bottom; j++) {
        let k = j * w + l
        for (let i = l; i < end; i++, k++) {
          const p = (map ? map[k] : k) * 4
          red += src[p]
          green += src[p + 1]
          blue += src[p + 2]
        }
      }
      const count = (bottom - top) * (end - l)
      red = shade(red / count)
      green = shade(green / count)
      blue = shade(blue / count)
    }
    const level = random ? value : sample8((red + green + blue) / 3)
    // Native projected distances use a truncated 16.16 scale. Round the
    // block center before projection, including on negative offsets.
    const scale = Math.floor((level * f.depth * 13) / 8) / 65536
    const ax = x + (pyramid ? n >> 1 : 0),
      ay = y + (pyramid ? n >> 1 : 0)
    const u = ax + Math.floor((ax - cx) * scale),
      t = ay + Math.floor((ay - cy) * scale)
    const b = pyramid ? u : solid ? x + n + Math.floor((x + n - cx) * scale) : u + n
    const k = pyramid ? t : solid ? y + n + Math.floor((y + n - cy) * scale) : t + n
    if (f.maskIncompleteBlocks && (u < 0 || t < 0 || b >= w || k >= h)) return

    const hasLeft = u > x,
      hasRight = b < x + n
    const j0 = Math.max(fromY, Math.min(y, t)),
      j1 = Math.min(toY, Math.max(y + n, k))
    if (j1 <= j0) return
    if (probe >= 0) {
      for (let j = j0; j < j1; j++) {
        if (counts[j] === w) continue
        const front = j >= t && j < k
        const y1 = j < t ? y : y + n,
          y2 = j < t ? t : k
        const a = hasLeft
          ? outer(outerLeft, x, u, y, t, k, j)
          : front
            ? flat(left, u)
            : cut(left, x, u, y1, y2, j, legacy)
        const r = hasRight
          ? outer(outerRight, x + n, b, y, t, k, j)
          : front
            ? flat(right, b)
            : cut(right, x + n, b, y1, y2, j, legacy)
        const low = Math.max(0, Math.floor(a.low)),
          hi = Math.min(w, Math.ceil(r.high))
        if (low >= hi) continue
        const base = j * w
        let seen = false
        for (let i = low; i < hi; i++)
          if (!done[base + i]) {
            seen = true
            if (i >= a.high && i + 1 <= r.low) {
              done[base + i] = 1
              counts[j]++
            }
          }
        if (seen) {
          if (j < firstRow[probe]) firstRow[probe] = j
          lastRow[probe] = j + 1
        }
      }
      return
    }
    // The colored seams are independent of the projected silhouette.
    // At an overhanging tip a pixel can contain both walls and background.

    if (hasLeft) color(leftColor, red, green, blue, pyramid ? 1 - level / 1020 : 15 / 16, byte)
    if (hasRight) color(rightColor, red, green, blue, pyramid ? 1 - level / 640 : 14 / 16, byte)
    if (t > y) color(topColor, red, green, blue, pyramid ? 1 + level / 765 : 18 / 16, byte)
    if (k < y + n) color(bottomColor, red, green, blue, pyramid ? 1 - level / 510 : 13 / 16, byte)
    if (solid) color(frontColor, red, green, blue, 1, byte)

    for (let j = j0; j < j1; j++) {
      const front = j >= t && j < k
      let middle
      if (front) {
        flat(left, u)
        flat(right, b)
        middle = frontColor
      } else {
        const y1 = j < t ? y : y + n,
          y2 = j < t ? t : k
        cut(left, x, u, y1, y2, j, legacy)
        cut(right, x + n, b, y1, y2, j, legacy)
        middle = j < t ? topColor : bottomColor
      }
      const a = hasLeft ? outer(outerLeft, x, u, y, t, k, j) : left
      const r = hasRight ? outer(outerRight, x + n, b, y, t, k, j) : right
      const first = Math.max(0, Math.floor(a.low + 1e-8))
      const lastX = Math.min(w, Math.ceil(r.high - 1e-8))
      let at = (j * w + first) * 4
      for (let i = first; i < lastX; i++, at += 4) {
        const mask = span(r, i) - span(a, i)
        if (mask <= 1e-8) continue
        const side =
          hasLeft && i < left.high - 1e-8
            ? leftColor
            : hasRight && i + 1 > right.low + 1e-8
              ? rightColor
              : null
        const ink = side ? span(right, i) - span(left, i) : 1
        if (front && !solid && !side) {
          const index = (j - t + y) * w + i - u + x
          const p = (map ? map[index] : index) * 4
          out[at] = src[p]
          out[at + 1] = src[p + 1]
          out[at + 2] = src[p + 2]
        } else {
          for (let c = 0; c < 3; c++) {
            const sample = side ? mix(side[c], middle[c], ink, byte) : middle[c]
            out[at + c] = mix(out[at + c], sample, mask, byte)
          }
        }
      }
    }
  }
  // Move inward from both edges on each axis. Consume one random byte
  // per cell, including the cropped cells. This also sets occlusion order.
  function next() {
    seed = (Math.imul(1103515245, seed) + 12345) & 65535
    return seed >> 8
  }
  const xAt = (i) => cx + (i < nx ? i - nx : cols - 1 - i) * n
  const yAt = (i) => cy + (i < ny ? i - ny : rows - 1 - i) * n
  if (dense) {
    for (let i = 0; i < levels.length; i++) levels[i] = next()
    // Only the cell immediately to the left of the center can draw the
    // last column on that side. Always paint this cell without clipping
    // so that a one-pixel gap cannot stall an otherwise covered row.
    if (cx)
      for (let j = 0; j < h; j++) {
        done[j * w + cx - 1] = 1
        counts[j] = 1
      }
    let up = cy,
      down = cy
    for (let row = rows - 1; row >= 0; row--) {
      const above = row < ny,
        y = yAt(row)
      for (let i = cols - 1; i >= 0; i--) {
        const id = row * cols + i
        draw(xAt(i), y, levels[id], above ? 0 : down, above ? up : h, id)
      }
      // No further cell reaches behind its base toward the center.
      if (above) up = Math.min(up, y)
      else down = Math.max(down, y + n)
      while (down < h && counts[down] === w) down++
      while (up > 0 && counts[up - 1] === w) up--
    }
  }
  for (let row = 0; row < rows; row++) {
    const y = yAt(row)
    for (let i = 0; i < cols; i++) {
      const x = xAt(i),
        id = row * cols + i
      if (!dense) draw(x, y, next(), 0, h)
      else if (x === cx - n) draw(x, y, levels[id], 0, h)
      else if (firstRow[id] < lastRow[id]) draw(x, y, levels[id], firstRow[id], lastRow[id])
    }
  }
  return out
}
