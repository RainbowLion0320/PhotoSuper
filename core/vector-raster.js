import { monotonePieces } from './path-paint-bounds.js'
import { throughCS5 } from './render-version.js'
import { alignContour } from './vector-align.js'

// The CS3–CS5 rasterizer snaps controls to a 1/32-pixel grid, then
// samples 17 by 5 subpixels. CS6 and newer sample 17 by 15. Keep both
// in document space so shared edges agree across tiles.
const horizontal = 17
export const legacyVectorGrid = (doc) =>
  throughCS5(doc?.versionInfo?.readerName) || doc?.versionInfo?.readerName === 'Adobe Photoshop Elements 10.0'
const fixed = 16
const quantize = (v, s) => Math.floor(v * s * fixed + 0.25) / fixed
const ySample = 0.5 - 0.5 / fixed

// The curve grid keeps one more fractional bit than the edge table.
// Evaluate flatness on whole subpixels. Half splits round each Bernstein
// sum just once. Rounding the intermediate lerps changes small ellipses.
const scaleX = horizontal * 32
const xGrid = (x) => Math.round(x * scaleX)
// Photoshop stops at 128 chords per monotone cubic, even if a child
// still fails the flatness test. Deeper subdivision enlarges large disks
// and changes the coverage of small tiles cut from long paths.
const curveDepth = 7
// Subdivision adds a half-unit bias then truncates towards zero. This
// differs from rounding for off-page coordinates. Do not apply the bias
// to input knots, the extrema split or the flatness test.
const splitValue = (v) => Math.trunc(v + 0.5)
function cubic(out, x, y, a, b, c, d, u, v, depth, scaleY) {
  const left = Math.floor(x / 32)
  const top = Math.floor(y / 32)
  const dx = Math.floor(u / 32) - left
  const dy = Math.floor(v / 32) - top
  const tolerance = Math.max(Math.abs(dx), Math.abs(dy)) + 0.5 * Math.min(Math.abs(dx), Math.abs(dy))
  const e1 = (Math.floor(a / 32) - left) * dy - (Math.floor(b / 32) - top) * dx
  const e2 = (Math.floor(c / 32) - left) * dy - (Math.floor(d / 32) - top) * dx
  if (!depth || (Math.abs(e1) <= tolerance && Math.abs(e2) <= tolerance)) {
    out.push(u / scaleX, v / scaleY)
    return out.length <= 1048576
  }
  const mx = splitValue((x + 3 * (a + c) + u) / 8)
  const my = splitValue((y + 3 * (b + d) + v) / 8)
  return (
    cubic(
      out,
      x,
      y,
      splitValue((x + a) / 2),
      splitValue((y + b) / 2),
      splitValue((x + 2 * a + c) / 4),
      splitValue((y + 2 * b + d) / 4),
      mx,
      my,
      depth - 1,
      scaleY,
    ) &&
    cubic(
      out,
      mx,
      my,
      splitValue((a + 2 * c + u) / 4),
      splitValue((b + 2 * d + v) / 4),
      splitValue((c + u) / 2),
      splitValue((d + v) / 2),
      u,
      v,
      depth - 1,
      scaleY,
    )
  )
}
export function flattenContour(path, legacy = false) {
  if (!path.knots?.length) return []
  const a = legacy
    ? path.knots.map(({ points }) => ({ points: points.map((x) => Math.round(x * 32) / 32) }))
    : path.knots
  const scaleY = (legacy ? 5 : 15) * 32
  const yGrid = (y) => Math.round(y * scaleY)
  const points = [a[0].points[2], a[0].points[3]]
  for (let i = 0; i < a.length - (path.open ? 1 : 0); i++) {
    const p = a[i].points,
      q = a[(i + 1) % a.length].points
    if (p[4] === p[2] && p[5] === p[3] && q[0] === q[2] && q[1] === q[3]) {
      points.push(q[2], q[3])
    } else {
      const segment = [
        [xGrid(p[2]), xGrid(p[4]), xGrid(q[0]), xGrid(q[2])],
        [yGrid(p[3]), yGrid(p[5]), yGrid(q[1]), yGrid(q[3])],
      ]
      for (const [x, y] of monotonePieces(segment)) {
        if (!cubic(points, x[0], y[0], x[1], y[1], x[2], y[2], x[3], y[3], curveDepth, scaleY)) return null
      }
    }
    if (points.length > 1048576) return null
  }
  return points
}

function collect(events, coords, top, bottom, state, vertical) {
  for (let i = 0, j = coords.length - 2; i < coords.length; j = i, i += 2) {
    const y = quantize(coords[j + 1], vertical),
      v = quantize(coords[i + 1], vertical)
    if (!Number.isFinite(y + v)) return false
    if (y === v) continue
    const first = Math.max(top, Math.ceil(Math.min(y, v) - ySample))
    const end = Math.min(bottom, Math.ceil(Math.max(y, v) - ySample))
    if (end <= first) continue
    let x = quantize(coords[j], horizontal),
      u = quantize(coords[i], horizontal)
    if (!Number.isFinite(x + u)) return false
    // The greater X endpoint covers an extra half of a fixed-point unit.
    // Put the correction on that endpoint, so the intersection interpolates
    // it along the edge and is independent of the contour winding.
    if (x > u) x += 0.5 / fixed
    else if (u > x) u += 0.5 / fixed
    events.push({ first, end, x, y, slope: (u - x) / (v - y), winding: v > y ? 1 : -1, hit: 0 })
    state.work += end - first
    if (events.length > 524288 || state.work > 16777216) return false
  }
  return true
}
const byHit = (a, b) => a.hit - b.hit
function crossings(group, y, limit) {
  const { events, active, spans, even } = group
  spans.length = 0
  let n = 0
  for (const e of active) if (e.end > y) active[n++] = e
  active.length = n
  while (group.index < events.length && events[group.index].first <= y) active.push(events[group.index++])
  for (const e of active)
    e.hit = Math.max(0, Math.min(limit, Math.floor(e.x + (y + ySample - e.y) * e.slope + 0.5) - group.origin))
  active.sort(byHit)
  let count = 0
  for (const e of active) {
    const next = count + e.winding
    if (even || !count !== !next) {
      if (spans.at(-1) === e.hit) spans.pop()
      else spans.push(e.hit)
    }
    count = next
  }
  return spans
}

// Endpoint pairs are sorted horizontal runs. Boolean operations apply
// to the geometry before averaging, even when two edges share a pixel.
function combine(a, b, op, into) {
  let i = 0,
    j = 0,
    inside = false
  into.length = 0
  while (i < a.length || j < b.length) {
    const x = Math.min(a[i] ?? Infinity, b[j] ?? Infinity)
    if (a[i] === x) i++
    if (b[j] === x) j++
    const left = i % 2 === 1,
      right = j % 2 === 1
    const active =
      op === 'subtract'
        ? left && !right
        : op === 'intersect'
          ? left && right
          : op === 'exclude'
            ? left !== right
            : left || right
    if (active !== inside) into.push(x)
    inside = active
  }
  return into
}
function step(out, base, limit, t, sign) {
  if (t >= limit) return
  const r = t % horizontal,
    idx = base + (t - r) / horizontal
  out[idx] += sign * (horizontal - r)
  if (r && t - r + horizontal < limit) out[idx + 1] += sign * r
}

export function vectorCoverage(paths, box, invert = false, legacy = false, depth = box.typeDoc?.depth ?? box.depth) {
  const { x, y, w, h } = box
  const vertical = legacy ? 5 : 15
  if (![x, y, w, h].every(Number.isSafeInteger) || !paths.length || w <= 0 || h <= 0 || w * h > 0x4000000)
    return null
  const top = y * vertical,
    bottom = (y + h) * vertical,
    limit = w * horizontal
  const groups = []
  const state = { work: 0 }
  let vertices = 0
  let group
  for (const path of paths) {
    if (!group || path.operation != null) {
      group = {
        events: [],
        active: [],
        spans: [],
        index: 0,
        even: path.fillRule === 'even-odd',
        operation: path.operation,
        origin: x * horizontal,
      }
      groups.push(group)
      // A large set of degenerate paths can cost more in boolean runs
      // than in edge crossings even if all of them fall outside the tile.
      if (groups.length > 4096 || groups.length * h * vertical > 8388608) return null
    }
    const drawing = alignContour(path, box.pathTransform)
    const coords = drawing.coords || flattenContour(drawing, legacy)
    if (
      !coords ||
      (vertices += coords.length) > 2097152 ||
      !collect(group.events, coords, top, bottom, state, vertical)
    )
      return null
  }
  for (const g of groups) g.events.sort((a, b) => a.first - b.first)
  const starts = ['subtract', 'intersect'].includes(groups[0]?.operation)
  const out = new Float32Array(w * h)
  const left = [],
    right = []
  for (let row = top; row < bottom; row++) {
    let runs = crossings(groups[0], row, limit)
    if (starts) runs = combine([0, limit], runs, groups[0].operation, left)
    for (let i = 1; i < groups.length; i++) {
      const g = groups[i]
      runs = combine(runs, crossings(g, row, limit), g.operation, runs === left ? right : left)
    }
    const base = Math.floor((row - top) / vertical) * w
    for (let j = 0; j < runs.length; j += 2) {
      step(out, base, limit, runs[j], 1)
      step(out, base, limit, runs[j + 1], -1)
    }
  }
  // Modern float masks convert their 255-step coverage by multiplying
  // with a single-precision reciprocal. Keep the legacy 85-step grid.
  const total = horizontal * vertical
  const scale = depth === 32 && !legacy ? Math.fround(1 / total) : 1 / total
  for (let base = 0; base < out.length; base += w) {
    let value = 0
    for (let i = base; i < base + w; i++) {
      value += out[i]
      out[i] = (invert ? total - value : value) * scale
    }
  }
  return out
}
