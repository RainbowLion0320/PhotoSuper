import { cubicExtrema, filePathPoint } from './paths.js'

// A layer-aligned paint uses a 1/32 pixel path box. Measure a temporary
// drawing copy, first matching the 8.24 coordinates the PSD will contain.
// Editing and geometry tools still use the analytic, unrounded path.
function point(v, extent) {
  return Math.round(32 * (extent ? filePathPoint(v, extent) : v))
}

// The derivative divided by three is A t² + 2 B t + C. Use the analytic
// root to pick its rising or falling branch. For the paint box, bisect on
// the integer grid. The odd unit of A belongs to the right half. Rounding
// only the final extremum displaces ramps on rotated or reversed curves.
function splitTime([a, b, c, d], root) {
  let A = d - 3 * c + 3 * b - a
  let B = a - 2 * b + c
  let C = b - a
  if (A * root + B < 0) {
    A = -A
    B = -B
    C = -C
  }
  let t = 0
  let step = 1
  for (let i = 0; i < 30; i++) {
    step *= 0.5
    const half = Math.floor(A / 2)
    const mid = half + 2 * (B + C)
    const otherBranch = A + 2 * B < 0
    if (mid === 0 && !otherBranch) return t + step
    if (otherBranch ? A > 0 : mid < 0) {
      t += step
      A -= half
      B += half
      C = mid
    } else {
      A = half
      C *= 2
    }
  }
  return t
}

function split(segment, axis, t) {
  const left = [],
    right = []
  const lerp = (x, y) => Math.round(x + (y - x) * t)
  for (const [a, b, c, d] of segment) {
    const p = lerp(a, b),
      q = lerp(b, c),
      r = lerp(c, d)
    const u = lerp(p, q),
      v = lerp(q, r)
    const m = lerp(u, v)
    // The split at an extremum has a flat tangent on this axis. Enforce
    // that even when its two rounded handles differ by one grid unit.
    left.push([a, p, left.length === axis ? m : u, m])
    right.push([m, right.length === axis ? m : v, r, d])
  }
  return [left, right]
}

function interiorRoots([a, b, c, d]) {
  if ((a <= b && b <= c && c <= d) || (a >= b && b >= c && c >= d)) return []
  return cubicExtrema(a, b, c, d).filter((t) => t > 0 && t < 1)
}

function pieces(segment, axis) {
  const roots = interiorRoots(segment[axis])
  if (!roots.length) return [segment]
  const [left, right] = split(segment, axis, splitTime(segment[axis], Math.min(...roots)))
  if (roots.length === 2) {
    // Locate the second extremum on the rounded remainder. A cubic has
    // at most two on each axis, so no recursive subdivision is necessary.
    const more = interiorRoots(right[axis])
    if (more.length) return [left, ...split(right, axis, splitTime(right[axis], Math.max(...more)))]
  }
  return [left, right]
}

// The same Y-then-X split is used on two grids. Paint geometry has 32
// steps per pixel, while the mask has 32 steps per antialiasing sample.
export function monotonePieces(segment) {
  return pieces(segment, 1).flatMap((row) => pieces(row, 0))
}

export function pathPaintBounds(paths, doc) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  const x = (v) => point(v, doc?.width)
  const y = (v) => point(v, doc?.height)
  function add(u, v) {
    left = Math.min(left, u)
    top = Math.min(top, v)
    right = Math.max(right, u)
    bottom = Math.max(bottom, v)
  }
  for (const { knots, open } of paths || []) {
    for (let i = 0; i < knots.length; i++) {
      const a = knots[i].points
      const b = knots[(i + 1) % knots.length].points
      if (
        (open && i === knots.length - 1) ||
        (a[2] === a[4] && a[3] === a[5] && b[0] === b[2] && b[1] === b[3])
      ) {
        add(x(a[2]), y(a[3]))
        continue
      }
      const segment = [
        [x(a[2]), x(a[4]), x(b[0]), x(b[2])],
        [y(a[3]), y(a[5]), y(b[1]), y(b[3])],
      ]
      // Photoshop partitions Y first and takes the control box of the
      // resulting X-monotone pieces, including their remaining handles.
      for (const [u, v] of monotonePieces(segment)) for (let j = 0; j < 4; j++) add(u[j], v[j])
    }
  }
  if (!Number.isFinite(left)) return null
  return { x: left / 32, y: top / 32, w: (right - left) / 32, h: (bottom - top) / 32 }
}
