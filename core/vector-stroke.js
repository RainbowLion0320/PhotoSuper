import { vectorCoverage, flattenContour } from './vector-raster.js'
import { tracePath } from './planes.js'
import { strokeBoundaries } from './vector-outlines.js'
import { traceDashCurve, sidedMeasure } from './vector-measure.js'
import { insetDash } from './vector-inset.js'
import { insetMark } from './vector-dash.js'
import { cornerDashes } from './dash-corners.js'
import { compoundRing, independentContours } from './vector-rings.js'
import { polygonInset, roundOffset, foldingInset } from './vector-offset.js'
import { strokeDashes } from './stroke-pattern.js'

// Build a winding outline from parallel strips and the wedges between
// them. Shared edges cancel in the scan converter before antialiasing,
// including where a curve crosses itself or a dash spans a corner.
const EPS = 1e-8
function ink(out, radius, st, center, dashed) {
  const join = st.lineJoinType || 'miter',
    cap = st.lineCapType || 'butt'
  const limit = st.miterLimit ?? 100
  const outerDashes = !center && st.lineAlignment === 'outside' && dashed
  const inside = !center && st.lineAlignment === 'inside'
  let floats = 0
  const append = (coords) => {
    // The sided stroke hands its outer edges to the renderer as single
    // precision positions. Quantize before applying pixel alignment.
    if (coords && (floats += coords.length) <= 1048576) {
      if (!center && !inside && !dashed)
        for (let i = 0; i < coords.length; i++) coords[i] = Math.fround(coords[i])
      out.push({ coords })
    } else floats = Infinity
  }
  const add = (...coords) => append(coords)
  const disk = (x, y, r = radius, dx = 1, dy = 0) => {
    const a = r * 0.5522847498307936
    const points = [
      [x - a, y - r, x, y - r, x + a, y - r],
      [x + r, y - a, x + r, y, x + r, y + a],
      [x + a, y + r, x, y + r, x - a, y + r],
      [x - r, y + a, x - r, y, x - r, y - a],
    ]
    const coords = flattenContour({
      knots: points.map((v) => ({
        points: v.map((a, i) =>
          i % 2 ? y + (v[i - 1] - x) * dy + (a - y) * dx : x + (a - x) * dx - (v[i + 1] - y) * dy,
        ),
      })),
    })
    append(coords)
  }
  function segment(x, y, u, v, dx, dy) {
    const a = dy * radius,
      b = -dx * radius
    // Split both caps at the centerline. Otherwise quantizing a wedge
    // and its adjacent strip separately leaves single-sample pinholes.
    // In a narrow loop a symmetric stroke can leak through the far
    // edge onto an unrelated branch. Extend just past the centerline
    // to cover the rounding error between the fill and the outline.
    const left = inside ? Math.min(1, 0.01 / radius) : 1
    const right = outerDashes ? Math.min(1, 0.125 / radius) : 1
    add(
      x,
      y,
      x + left * a,
      y + left * b,
      u + left * a,
      v + left * b,
      u,
      v,
      u - right * a,
      v - right * b,
      x - right * a,
      y - right * b,
    )
    return { x, y, u, v, dx, dy, a, b, strip: out.at(-1) }
  }
  function corner(p, q, sharp) {
    const { x, y } = q
    const turn = p.dx * q.dy - p.dy * q.dx
    const dot = p.dx * q.dx + p.dy * q.dy
    if (Math.abs(turn) < EPS && dot > 0) return
    const side = turn < 0 ? -1 : 1
    if ((outerDashes && side < 0) || (inside && side > 0)) return
    const a = side * (side > 0 ? p.a : q.a),
      b = side * (side > 0 ? p.b : q.b)
    const c = side * (side > 0 ? q.a : p.a),
      d = side * (side > 0 ? q.b : p.b)
    if ((!sharp || join === 'round') && dot < 0.999) {
      // Round only the outside of a corner. A full disk would extend
      // beyond the neighboring dash cap on tightly curved strokes.
      const start = Math.atan2(b, a),
        sweep = Math.acos(Math.max(-1, dot))
      const n = Math.min(128, Math.max(1, Math.ceil(sweep * Math.sqrt(radius * 3))))
      const coords = [x, y, x + a, y + b]
      for (let i = 1; i < n; i++) {
        const t = start + (i * sweep) / n
        coords.push(x + radius * Math.cos(t), y + radius * Math.sin(t))
      }
      coords.push(x + c, y + d)
      append(coords)
    } else if (
      (!sharp || join === 'miter' || join === 'round') &&
      1 + dot > EPS &&
      2 <= (1 + dot) * limit * limit
    ) {
      add(x, y, x + a, y + b, x + (a + c) / (1 + dot), y + (b + d) / (1 + dot), x + c, y + d)
    } else add(x, y, x + a, y + b, x + c, y + d)
  }
  function end(p, first) {
    const x = first ? p.x : p.u,
      y = first ? p.y : p.v
    const half = center ? radius : radius / 2
    if (cap === 'round') {
      const side = center ? 0 : st.lineAlignment === 'outside' ? 0.5 : -0.5
      disk(x + side * p.a, y + side * p.b, half, p.dx, p.dy)
    }
    if (cap === 'square') {
      const d = first ? -half : half
      if (!center) {
        // Never extend a square cap through the perpendicular edge at
        // a corner. Its back edge sits exactly on the original path.
        const sign = inside ? -1 : 1
        const p0 = first ? [x + d * p.dx, y + d * p.dy] : [x, y]
        const p1 = first ? [x, y] : [x + d * p.dx, y + d * p.dy]
        const q0 = [p0[0] + sign * p.a, p0[1] + sign * p.b]
        const q1 = [p1[0] + sign * p.a, p1[1] + sign * p.b]
        if (inside) add(...p0, ...p1, ...q1, ...q0)
        else add(...p0, ...q0, ...q1, ...p1)
      } else if (first) segment(x + d * p.dx, y + d * p.dy, x, y, p.dx, p.dy)
      else segment(x, y, x + d * p.dx, y + d * p.dy, p.dx, p.dy)
    }
  }
  return { segment, corner, end, append, overflow: () => floats === Infinity }
}

function pattern(dashes, offset) {
  if (!dashes.length) return null
  const sizes = dashes.length % 2 ? [...dashes, ...dashes] : dashes
  const period = sizes.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(period + offset) || period < EPS || sizes.some((v) => v < 0)) return false
  let i = 0,
    skip = ((offset % period) + period) % period
  while (i < sizes.length - 1 && skip >= sizes[i]) skip -= sizes[i++]
  return {
    draw: i % 2 === 0,
    left: sizes[i] - skip,
    advance() {
      i = (i + 1) % sizes.length
      this.left = sizes[i]
      this.draw = i % 2 === 0
    },
  }
}
// A centered box carries the dash phase through three successive
// right angles. Photoshop assigns a boundary to the outgoing edge.
// The incoming run ends on a single-precision distance grid, and the
// returning edge starts on the other side of that grid cell. Tiny PSD
// fixed-point errors can otherwise switch an entire miter on or off.
// Only settle ambiguous joins here. Caps and the actual lengths keep
// their original precision, so nothing moves farther down the path.
function boxJoins(path, sizes, offset) {
  if (path.open || path.knots?.length !== 4) return
  const points = []
  for (const {
    points: [a, b, x, y, c, d],
  } of path.knots) {
    if (a !== x || c !== x || b !== y || d !== y) return
    points.push([Math.fround(x), Math.fround(y)])
  }
  const [a, b, c, d] = points
  const i = a[0] === b[0] ? 1 : 0,
    j = 1 - i
  if (a[j] !== b[j] || b[i] !== c[i] || c[j] !== d[j] || d[i] !== a[i]) return
  const w = Math.abs(b[i] - a[i]),
    h = Math.abs(c[j] - b[j])
  if (!(w > 0 && h > 0)) return
  const step = (x) => 2 ** (Math.floor(Math.log2(x)) - 23)
  const u = step(w),
    v = step(h)
  const down = Math.floor(w / u) * u
  const across = Math.ceil(down / v) * v + h
  const back = (Math.ceil(across / u) + Math.ceil(w / u)) * u
  const joins = []
  for (const [k, length, rounded] of [
    [2, w + h, down + h],
    [3, 2 * w + h, back],
  ]) {
    if (length === rounded || Math.abs(length - rounded) > 1 / 1024) continue
    const on = pattern(sizes, offset + rounded)?.draw
    if (on !== pattern(sizes, offset + length)?.draw) joins[k] = on
  }
  return joins
}
export function strokePlane(paths, box, radius, st, dashes, offset, center, maskPlane) {
  const sizes = strokeDashes(dashes, st.lineCapType, center)
  if (!sizes) return null
  let dash = pattern(sizes, offset)
  if (dash === false || !(radius > 0)) return null
  if (!dash && maskPlane && paths.length === 1 && !['subtract', 'intersect'].includes(paths[0].operation)) {
    const inside = st.lineAlignment === 'inside'
    const outer = center || !inside ? roundOffset(paths[0], radius, center) : paths[0]
    const inner =
      center || inside
        ? roundOffset(paths[0], -radius, center) || (!center && polygonInset(paths[0], radius))
        : paths[0]
    if (outer && inner) {
      const ring = vectorCoverage([outer, { ...inner, operation: 'subtract' }], box)
      if (!ring) return null
      if (center) ring.silhouette = vectorCoverage([outer], box)
      else relativeCoverage(ring, maskPlane, inside)
      return ring
    }
  }
  if (!dash && maskPlane && paths.length > 1) {
    const inside = st.lineAlignment === 'inside'
    const ring = compoundRing(paths, box, radius, center, inside, maskPlane)
    if (ring) {
      if (!center) relativeCoverage(ring, maskPlane, inside)
      return ring
    }
  }
  const shapes = strokeBoundaries(paths, center)
  if (!shapes) return null
  const out = []
  const sided =
    maskPlane &&
    dash &&
    !center &&
    st.lineAlignment === 'inside' &&
    (st.lineCapType || 'butt') === 'butt' &&
    paths.length === shapes.length
  const independent = sided && independentContours(paths, radius)
  const folds = sided && !independent && paths.length === 1 && foldingInset(paths[0], radius)
  let marks = independent || folds ? [] : null
  const angled = sided && !marks && cornerDashes(shapes, st, radius, sizes, offset)
  const { segment, corner, end, append, overflow } = ink(out, radius, st, center, !!dash)
  let work = 0,
    markKnots = 0
  for (const path of shapes) {
    if (center) dash = pattern(sizes, offset)
    const joins = center && dash && (st.lineCapType || 'butt') === 'butt' && boxJoins(path, sizes, offset)
    let index = 0,
      tangent
    let x,
      y,
      prev,
      first,
      began = false,
      closed = false,
      arriving
    let bad = false
    const run = path.points && !center && dash && st.lineAlignment === 'inside' ? [] : null
    // Intersecting contours are stitched together from chord fragments.
    // A cut is not the endpoint of the original cubic. Reusing t=0 or
    // t=1 there would shift all the remaining marks by a whole arc.
    const measure = !center && dash && path.points && !path.points.some((p) => p.cut)
    let from, to
    function flush() {
      if (!run?.length) return
      if (marks) {
        const pieces = insetMark(run, radius, folds)
        if (!pieces) marks = null
        else {
          for (const mark of pieces) {
            if ((markKnots += mark.knots.length) > 131072) {
              marks = null
              break
            }
            if (mark.folded || marks.at(-1)?.folded) mark.operation = 'combine'
            marks.push(mark)
          }
        }
      }
      insetDash(run, radius, st.lineCapType, end, append)
      run.length = 0
      prev = null
    }
    const trace = {
      moveTo(a, b) {
        x = a
        y = b
      },
      lineTo(u, v, measured, smooth = false) {
        if (bad) return false
        const size = Math.hypot(u - x, v - y)
        if (!Number.isFinite(size)) {
          bad = true
          return
        }
        if (size < EPS) return
        const dx = (u - x) / size,
          dy = (v - y) / size
        const override = joins ? joins[index++] : undefined
        if (joins) {
          if (override && tangent) corner(tangent, { x, y, dx, dy, a: dy * radius, b: -dx * radius }, true)
          tangent = { dx, dy, a: dy * radius, b: -dx * radius }
        }
        const metric = measure && sidedMeasure(from, to)
        if (metric) measured = metric.size
        const units = measured > EPS ? measured / size : 1
        let t = 0
        while (t < size - EPS) {
          if (++work > 60000 || out.length > 120000 || overflow()) {
            bad = true
            return
          }
          const n = dash ? Math.min(dash.left / units, size - t) : size - t
          // Slivers of a sided dash at the end of a straight segment
          // consume distance, but should not paint a whole miter or cap.
          const sliver = !center && !from?.curve && !to?.curve && n < 1 / 256 && size > n
          const draw = !dash || (dash.draw && !sliver)
          if (draw || angled) {
            const l = metric ? metric.fraction(t / size) * size : t
            const r = metric ? metric.fraction((t + n) / size) * size : t + n
            if (angled && n > EPS) angled.add(from, to, x, y, dx, dy, size, l, r, draw)
            if (draw && (n > EPS || st.lineCapType === 'round' || st.lineCapType === 'square')) {
              const s = segment(x + l * dx, y + l * dy, x + r * dx, y + r * dy, dx, dy)
              if (overflow()) {
                bad = true
                return false
              }
              if (smooth) s.smooth = true
              if (arriving && !prev && t === 0 && override == null) corner(arriving, s, true)
              if (run) {
                if (prev) corner(prev, s, true)
                run.push({ s, from, to, left: l / size, right: r / size })
              } else if (prev) {
                if (t > 0 || override == null) corner(prev, s, !prev.smooth)
              } else if (!began) first = s
              else end(s, true)
              prev = s
            }
          }
          if (!draw && n > EPS && prev) {
            if (run) flush()
            else end(prev, false)
            prev = null
          }
          if (n > EPS) began = true
          t += n
          if (dash) {
            dash.left -= n * units
            if (dash.left <= EPS) dash.advance()
          }
        }
        // An exact gap-to-mark transition belongs to the outgoing edge.
        // Keep the incoming tangent for its join, including the closing seam.
        arriving =
          center && !path.points && dash?.draw && !prev ? { dx, dy, a: dy * radius, b: -dx * radius } : null
        x = u
        y = v
      },
      closePath() {
        closed = true
      },
      bezierCurveTo(a, b, c, d, u, v) {
        if (bad || !center || !dash) {
          bad = true
          return
        }
        const limit = Math.floor(65536 / path.knots.length)
        if (limit < 4 || traceDashCurve(trace.lineTo, x, y, a, b, c, d, u, v, Math.min(256, limit)) === null)
          bad = true
      },
    }
    if (path.points) {
      const pts = path.points
      trace.moveTo(pts[0].x, pts[0].y)
      for (let i = 1; i <= pts.length; i++) {
        const p = pts[i % pts.length]
        from = pts[i - 1]
        to = p
        trace.lineTo(p.x, p.y)
      }
      trace.closePath()
    } else tracePath(trace, path, !center || !dash, center && dash && !path.open ? Math.fround : undefined)
    if (bad) return null
    flush()
    if (closed && first && arriving) corner(arriving, first, true)
    if (closed && prev && first && (!dash || (center && (path.points || dash.draw))))
      corner(prev, first, true)
    else {
      if (prev) end(prev, false)
      if (first) end(first, true)
    }
    if (overflow()) return null
  }
  if (!out.length) return new Float32Array(box.w * box.h)
  if (angled) {
    const plane = angled.coverage(paths, box)
    if (plane) return plane
  }
  if (marks?.length) {
    const plane = vectorCoverage(marks, box)
    marks[0].operation = 'combine'
    const silhouette = plane && vectorCoverage(paths.concat(marks), box)
    if (silhouette) {
      plane.silhouette = silhouette
      return plane
    }
  }
  if (!center && maskPlane) {
    const inside = st.lineAlignment === 'inside'
    out[0].operation = inside ? 'intersect' : 'combine'
    const clipped = vectorCoverage(paths.concat(out), box)
    if (!clipped) return null
    if (!inside) for (let i = 0; i < clipped.length; i++) clipped[i] -= maskPlane[i]
    relativeCoverage(clipped, maskPlane, inside)
    return clipped
  }
  const plane = vectorCoverage(out, box)
  if (plane && center && !paths[0].open && maskPlane) {
    // The outer silhouette and the stroke can occupy the same subpixels.
    // Boolean union keeps a subpixel-wide border from darkening twice.
    out[0].operation = 'combine'
    plane.silhouette = vectorCoverage(paths.concat(out), box)
  }
  return plane
}

function relativeCoverage(plane, mask, inside) {
  for (let i = 0; i < plane.length; i++) {
    const available = inside ? mask[i] : 1 - mask[i]
    plane[i] = available > 0 ? Math.min(1, Math.max(0, plane[i] / available)) : 0
  }
}
