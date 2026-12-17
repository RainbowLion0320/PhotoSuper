// Elliptical Marquee uses a symmetric, integer curved edge. Interpolate
// between the inner and outer corners of a pixel, in the coordinate
// system of the *unclipped* ellipse. Work only on the visible rectangle.
import { dimensions } from './surface.js'

const side = 32768
const radius = side * side

function axis(span, first, count) {
  const lo = new Uint32Array(count)
  const hi = new Uint32Array(count)
  for (let i = 0; i < count; i++) {
    const dist = Math.abs((first + i) * 2 + 1 - span)
    lo[i] = Math.trunc(((dist - 1) * side) / span) ** 2
    hi[i] = Math.trunc(((dist + 1) * side) / span) ** 2
  }
  return [lo, hi]
}

function coverage(inside, outside) {
  if (inside <= 0) return 0
  if (outside <= 0) return 255
  // Keep the same 16 significant bits of both distances before division.
  // Computing the fractional ratio first changes isolated boundary pixels.
  const span = inside + outside
  const shift = Math.max(0, 16 - Math.clz32(span))
  return Math.ceil(((inside >>> shift) * 255) / (span >>> shift))
}

export function ellipseMask(ellipse, clip = ellipse, antialias = true) {
  const { width, height } = clip
  dimensions(width, height)
  const [left, right] = axis(ellipse.width, clip.x - ellipse.x, width)
  const [top, bottom] = axis(ellipse.height, clip.y - ellipse.y, height)
  const mask = new Uint8ClampedArray(width * height)
  for (let y = 0, j = 0; y < height; y++) {
    const near = radius - top[y]
    const far = bottom[y] - radius
    for (let x = 0; x < width; x++, j++) {
      const v = coverage(near - left[x], right[x] + far)
      mask[j] = antialias ? v : v >= 128 ? 255 : 0
    }
  }
  return mask
}
