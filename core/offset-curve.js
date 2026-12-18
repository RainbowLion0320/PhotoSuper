// Draw offset outlines on a temporary chain, with unit tangents at
// each end. Original mask knots and file coordinates remain untouched.
function inset(p, d) {
  return { ...p, x: p.x - d * p.dy, y: p.y + d * p.dx }
}

// Find the offset's midpoint in the basis of the two endpoint tangents.
// The control lengths are fractions of the distances to their crossing.
function handles(a, b, A, B, l, k, d, reverse) {
  const det = a.dx * b.dy - a.dy * b.dx
  const dot = a.dx * b.dx + a.dy * b.dy
  if (dot < -1e-5) return
  if (Math.abs(det) < 1e-5) return [l, k]
  const x = B.x - A.x,
    y = B.y - A.y
  const p = (x * b.dy - y * b.dx) / det
  const q = (a.dx * y - a.dy * x) / det
  // Beyond the radius of curvature both offset tangents reverse.
  // Accept signed controls only when the caller isolated this branch.
  if (reverse ? !(p < 0 && q < 0) : !(p > 0 && q > 0)) return
  const ax = l * a.dx,
    ay = l * a.dy,
    bx = k * b.dx,
    by = k * b.dy
  const dx = b.x - a.x,
    dy = b.y - a.y
  let lo = 0,
    hi = 1,
    ratio
  for (let i = 0; i < 23; i++) {
    const t = (lo + hi) / 2,
      u = 1 - t
    const r = t * t * (t + 3 * u),
      s = 3 * u * u * t,
      h = 3 * t * t * u
    const m = u * (u - 2 * t),
      n = t * (t - 2 * u),
      v = 2 * t * u
    const vx = m * ax + n * bx + v * dx,
      vy = m * ay + n * by + v * dy
    const f = d / Math.hypot(vx, vy)
    const X = a.x - A.x + r * dx + s * ax - h * bx - vy * f
    const Y = a.y - A.y + r * dy + s * ay - h * by + vx * f
    const left = (X * b.dy - Y * b.dx) / (det * p)
    const right = (a.dx * Y - a.dy * X) / (det * q)
    if (left + right < 1) lo = t
    else hi = t
    ratio = ((left - 0.5) * 8) / 3
  }
  if (!(ratio > 0 && ratio < 1)) return
  const rounded = Math.round(ratio * 107) / 107
  return [rounded * p, rounded * q]
}
export function appendCubic(chain, a, b, l, k) {
  let prev = chain.at(-1)
  if (!prev) {
    prev = [a.x, a.y, a.x, a.y]
    chain.push(prev)
  } else if (Math.hypot(prev[2] - a.x, prev[3] - a.y) > 1e-5) return false
  prev[4] = a.x + a.dx * l
  prev[5] = a.y + a.dy * l
  chain.push([b.x - b.dx * k, b.y - b.dy * k, b.x, b.y, b.x, b.y])
  return true
}

function measure(A, B, l, k, t) {
  const u = 1 - t,
    r = t * t * (t + 3 * u),
    s = 3 * t * u * u,
    h = 3 * u * t * t
  const m = l * u * (u - 2 * t),
    n = k * t * (t - 2 * u),
    v = 2 * u * t
  const x = B.x - A.x,
    y = B.y - A.y
  return {
    x: A.x + r * x + s * l * A.dx - h * k * B.dx,
    y: A.y + r * y + s * l * A.dy - h * k * B.dy,
    dx: m * A.dx + n * B.dx + v * x,
    dy: m * A.dy + n * B.dy + v * y,
  }
}

// Check the distance to the fitted curve along three normals of the
// source. Chord length or control-point shift alone cannot measure this
// error on an ellipse or on an asymmetric fragment of a quarter turn.
function follows(a, b, l, k, A, B, p, q, d) {
  for (let i = 1; i <= 3; i++) {
    const t = i / 4
    const src = measure(a, b, l, k, t)
    const speed = Math.hypot(src.dx, src.dy)
    if (!speed) return false
    let u = t
    for (let step = 0; step < 6; step++) {
      const dst = measure(A, B, p, q, u)
      const x = dst.x - src.x,
        y = dst.y - src.y
      const dot = src.dx * dst.dx + src.dy * dst.dy
      const advance = (x * src.dx + y * src.dy) / (3 * dot)
      if (Math.abs(advance) < 1e-8) {
        const offset = (y * src.dx - x * src.dy) / speed
        if (!(Math.abs(offset - d) <= 0.1)) return false
        break
      }
      u -= advance
      if (!(u > 0 && u < 1) || step === 5) return false
    }
  }
  return true
}

export function appendOffset(chain, a, b, l, k, d, reverse = false, depth = 0) {
  const A = inset(a, d),
    B = inset(b, d)
  if (!l && !k) return appendCubic(chain, A, B, 0, 0)
  const lengths = handles(a, b, A, B, l, k, d, reverse)
  if (!lengths) return false
  if (follows(a, b, l, k, A, B, ...lengths, d)) return appendCubic(chain, A, B, ...lengths)
  // Bisect the original cubic, not its approximation. The two offsets
  // share a tangent and meet without a visible corner or a second cap.
  if (depth >= 4) return false
  const p = measure(a, b, l, k, 0.5)
  const speed = Math.hypot(p.dx, p.dy)
  if (speed < 1e-8) return false
  p.dx /= speed
  p.dy /= speed
  return (
    appendOffset(chain, a, p, l / 2, speed / 2, d, reverse, depth + 1) &&
    appendOffset(chain, p, b, speed / 2, k / 2, d, reverse, depth + 1)
  )
}

// A tilted quarter turn crosses one horizontal or vertical extremum.
// Split there first, before quantizing the handles of either offset.
export function appendTurn(chain, a, b, l, k, d) {
  if (Math.min(Math.abs(a.dx), Math.abs(a.dy)) <= 1e-5) return appendOffset(chain, a, b, l, k, d)
  const axis = a.dx * b.dx < 0 ? 'dx' : 'dy'
  if (a[axis] * b[axis] >= 0) return false
  let lo = 0,
    hi = 1
  for (let i = 0; i < 40; i++) {
    const t = (lo + hi) / 2
    if (measure(a, b, l, k, t)[axis] * a[axis] > 0) lo = t
    else hi = t
  }
  const t = (lo + hi) / 2,
    p = measure(a, b, l, k, t)
  p[axis] = 0
  const speed = Math.hypot(p.dx, p.dy)
  if (!(speed > 1e-8)) return false
  p.dx /= speed
  p.dy /= speed
  return (
    appendOffset(chain, a, p, l * t, speed * t, d) &&
    appendOffset(chain, p, b, speed * (1 - t), k * (1 - t), d)
  )
}
