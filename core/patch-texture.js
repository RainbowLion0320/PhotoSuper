import { number, check } from './surface.js'
import { selectionWeight } from './selection-mask.js'
import { noise } from './blend.js'

// Search overlapping patches around the defect. Unknown guide colors come
// from the smooth extension in healing.js. Compare relative detail as well
// as absolute color, then propagate good translations between neighbours.
export function patchTexture(doc, box, reader, guide, o) {
  const { x, y, width: w, height: h, mask } = box
  const step = Math.max(2, Math.ceil(Math.sqrt((w * h) / 3600)))
  const nx = Math.ceil(w / step),
    ny = Math.ceil(h / step),
    nodes = new Array(nx * ny)
  const adapt = number(o.colorAdapt ?? 0.62, 0, 1),
    structure = number(o.structure ?? 0.65, 0, 1)
  const deltas = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, -1],
    [0, 1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [2, 0],
    [0, 2],
    [-2, 0],
    [0, -2],
  ]
  const area = o.sourceArea || (o.donor ? { x: 0, y: 0, width: doc.width, height: doc.height } : null)
  const source = area || { x: 0, y: 0, width: doc.width, height: doc.height }
  const seed = o.seed ?? o.brush?.seed ?? 0
  const radius = Math.max(24, Math.min(1024, Math.ceil(Math.max(w, h) * 1.4)))
  let trial = 0
  const random = () => noise(++trial, 11, seed)
  const p = [0, 0, 0, 0]
  const valid = (u, v) =>
    u >= 0 &&
    v >= 0 &&
    u < doc.width &&
    v < doc.height &&
    (o.donor || !selectionWeight(box, u, v)) &&
    (!area || selectionWeight(area, u, v) > 128)
  // Local affine candidates are anchored at each patch center. Propagating a
  // neighbour also transforms its center, so repeated lines stay continuous.
  const transforms = !!(o.rotationRange || o.mirror || o.scale)
  const rotated = () => {
    const angle = o.rotationRange ? ((random() * 2 - 1) * o.rotationRange * Math.PI) / 180 : 0
    const scale = o.scale ? 2 ** (random() - 0.5) : 1
    const a = Math.cos(angle) * scale,
      b = Math.sin(angle) * scale
    const m = o.mirror && random() > 0.5 ? -1 : 1
    return [m * a - 1, m * b, -b, a - 1]
  }
  const mx = (m, x, y) => Math.round(m[0] * x + m[2] * y)
  const my = (m, x, y) => Math.round(m[1] * x + m[3] * y)
  const sampleStep = Math.max(1, Math.round(step * 0.85))
  for (let v = 0; v < ny; v++)
    for (let u = 0; u < nx; u++) {
      const cx = x + u * step + (step >> 1),
        cy = y + v * step + (step >> 1)
      let active = false
      const stencil = []
      for (const [dx, dy] of deltas) {
        const a = cx - x + dx * sampleStep,
          b = cy - y + dy * sampleStep
        if (a < 0 || a >= w || b < 0 || b >= h) continue
        const i = b * w + a,
          j = i * 4,
          real = !mask[i]
        if (!real) active = true
        stencil.push([x + a, y + b, guide[j], guide[j + 1], guide[j + 2], real ? 4 : 0.5])
      }
      if (!active || !stencil.length) continue
      nodes[v * nx + u] = { cx, cy, stencil, cost: Infinity, dx: 0, dy: 0, red: 0, green: 0, blue: 0 }
    }
  function evaluate(n, dx, dy, matrix = null) {
    if ((!o.donor && !dx && !dy) || !valid(n.cx + dx, n.cy + dy)) return
    let total = 0,
      weight = 0,
      r = 0,
      g = 0,
      b = 0,
      failures = 0
    for (const [u, v, red, green, blue, k] of n.stencil) {
      const tx = u + dx + (matrix ? mx(matrix, u - n.cx, v - n.cy) : 0)
      const ty = v + dy + (matrix ? my(matrix, u - n.cx, v - n.cy) : 0)
      if (!valid(tx, ty)) {
        failures++
        continue
      }
      reader.pixel(tx, ty, p)
      if (p[3] < 0.05) {
        failures++
        continue
      }
      const dr = red - p[0],
        dg = green - p[1],
        db = blue - p[2]
      r += k * dr
      g += k * dg
      b += k * db
      weight += k
      total += k * (dr * dr + dg * dg + db * db)
    }
    if (!weight || failures > n.stencil.length * 0.45) return
    r /= weight
    g /= weight
    b /= weight
    const cost =
      total / weight - adapt * 0.9 * (r * r + g * g + b * b) + failures * 460 + Math.hypot(dx, dy) * 0.07
    if (cost < n.cost) {
      n.matrix = matrix
      n.cost = cost
      n.dx = dx
      n.dy = dy
      n.red = r * adapt
      n.green = g * adapt
      n.blue = b * adapt
    }
  }
  const passes = 3 + Math.round(structure * 3)
  for (let pass = 0; pass < passes; pass++) {
    const dir = pass % 2 ? -1 : 1
    for (let k = 0; k < nodes.length; k++) {
      const i = dir > 0 ? k : nodes.length - 1 - k,
        n = nodes[i]
      if (!n) continue
      if (!pass) {
        // Seeding along cardinal directions is helpful for repeated lines.
        for (let distance = step; distance <= radius; distance *= 2) {
          evaluate(n, distance, 0)
          evaluate(n, -distance, 0)
          evaluate(n, 0, distance)
          evaluate(n, 0, -distance)
        }
        if (area)
          for (let j = 0; j < 16; j++) {
            evaluate(
              n,
              source.x + Math.floor(random() * source.width) - n.cx,
              source.y + Math.floor(random() * source.height) - n.cy,
              transforms && j % 2 ? rotated() : null,
            )
          }
      }
      for (const neighbor of [nodes[i - dir], nodes[i - dir * nx]]) {
        if (neighbor && isFinite(neighbor.cost)) {
          const old = n.cost
          const m = neighbor.matrix
          const tx = n.cx - neighbor.cx,
            ty = n.cy - neighbor.cy
          evaluate(n, neighbor.dx + (m ? mx(m, tx, ty) : 0), neighbor.dy + (m ? my(m, tx, ty) : 0), m)
          if (n.cost < old) n.cost *= 1 - 0.06 * structure
        }
      }
      for (let r = radius; r >= 1; r = Math.floor(r / 2)) {
        const dx = (pass ? n.dx : 0) + Math.floor(random() * (r * 2 + 1)) - r
        const dy = (pass ? n.dy : 0) + Math.floor(random() * (r * 2 + 1)) - r
        evaluate(n, dx, dy, transforms && random() < 0.45 ? rotated() : n.matrix)
      }
    }
  }
  // Explicit sampling areas can be smaller than one patch. Use only allowed
  // donors for any gaps, even on thin masks or tiny canvases.
  let pool
  function fallback(xx, yy) {
    if (!pool) {
      pool = []
      let seen = 0
      for (let y = area.y; y < area.y + area.height; y++)
        for (let x = area.x; x < area.x + area.width; x++) {
          if (!valid(x, y)) continue
          reader.pixel(x, y, p)
          if (p[3] < 0.05) continue
          seen++
          const index = seen <= 2048 ? seen - 1 : Math.floor(random() * seen)
          if (index < 2048) pool[index] = p.slice()
        }
      check(pool.length, '指定的取样范围内没有足够的有效像素')
    }
    return pool[Math.floor(noise(xx, yy, seed) * pool.length) % pool.length]
  }
  let replaced = 0
  for (let v = 0, i = 0; v < h; v++)
    for (let u = 0; u < w; u++, i++)
      if (mask[i]) {
        const xx = x + u,
          yy = y + v,
          tx = Math.floor(u / step),
          ty = Math.floor(v / step)
        let r = 0,
          g = 0,
          b = 0,
          total = 0
        for (let dv = Math.max(0, ty - 1); dv < Math.min(ny, ty + 2); dv++)
          for (let du = Math.max(0, tx - 1); du < Math.min(nx, tx + 2); du++) {
            const n = nodes[dv * nx + du]
            if (!n || !isFinite(n.cost)) continue
            const m = n.matrix
            const sx = xx + n.dx + (m ? mx(m, xx - n.cx, yy - n.cy) : 0)
            const sy = yy + n.dy + (m ? my(m, xx - n.cx, yy - n.cy) : 0)
            if (!valid(sx, sy)) continue
            const d = ((n.cx - xx) ** 2 + (n.cy - yy) ** 2) / (step * step)
            if (d > 2.25) continue
            reader.pixel(sx, sy, p)
            const weight = ((2.25 - d) ** 2 / (240 + n.cost)) * p[3]
            r += (p[0] + n.red) * weight
            g += (p[1] + n.green) * weight
            b += (p[2] + n.blue) * weight
            total += weight
          }
        if (!total && area) {
          const sample = fallback(xx, yy)
          const j = i * 4
          r = sample[0] * (1 - adapt) + guide[j] * adapt
          g = sample[1] * (1 - adapt) + guide[j + 1] * adapt
          b = sample[2] * (1 - adapt) + guide[j + 2] * adapt
          total = 1
        }
        if (total) {
          replaced++
          const j = i * 4
          guide[j] = r / total
          guide[j + 1] = g / total
          guide[j + 2] = b / total
          guide[j + 3] = 255
        }
      }
  if (area) check(replaced, '指定的取样范围内没有足够的有效像素')
}
