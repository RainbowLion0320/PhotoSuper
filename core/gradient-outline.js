// A dashed outline can be entirely antialiased. Its visible color mixes
// two *paints*, then the layer's straight alpha applies to their result.
// Find the range of outline weights the saved layer permits. One weight
// must satisfy all three channels, independent of the page underneath.
import { grainByte, grainPeriod } from './blend.js'
import { gradientPaintBounds, legacyPlateTable, patternPixels } from './fills.js'
import { gradientIndex } from './gradient-grid.js'
import { grainSolution } from './gradient-page.js'
import { patternOrigin } from './pattern-origin.js'
import { intersection } from './planes.js'

const mix = (base, color, weight) => base + Math.round(((color - base) * weight) / 255)
const sample = (v, phase, x, y, width) => (v + grainByte(((phase + y * width) % grainPeriod) + x)) >> 8
const byte = (data, i) => Math.round(data[i] * 255)

// For integer colors, rounding a blend to C is equivalent to
// 255(C-B)-127 <= (S-B)w <= 255(C-B)+127. No division at zero contrast.
function interval(base, color, target) {
  const step = color - base
  if (!step) return target === base ? [0, 255] : [256, -1]
  const delta = (target - base) * 255 * Math.sign(step)
  return [Math.ceil((delta - 127) / Math.abs(step)), Math.floor((delta + 127) / Math.abs(step))]
}
function bounds(src, i, divisor, paint, t, grid, j, x, y, width, phases, tests) {
  let min = 0,
    max = 255
  const options = []
  for (let k = 0; k < 3; k++) {
    const v = grid[k][j],
      base = byte(paint, t + k),
      target = Math.round(src[i + k] * divisor)
    if (phases) {
      const [a, b] = interval(base, sample(v, phases[k], x, y, width), target)
      min = Math.max(min, a)
      max = Math.min(max, b)
    } else {
      const lo = interval(base, v >> 8, target),
        hi = interval(base, (v + 255) >> 8, target)
      min = Math.max(min, Math.min(lo[0], hi[0]))
      max = Math.min(max, Math.max(lo[1], hi[1]))
      options.push([lo, hi])
    }
    if (min > max) return
  }
  if (!phases) {
    const admits = ([a, b]) => a <= max && b >= min && a <= b
    for (let k = 0; k < 3; k++) {
      const [lo, hi] = options[k].map(admits)
      if (!lo && !hi) return
      if (lo !== hi) tests[k].push({ x, y, threshold: 256 - (grid[k][j] & 255), high: hi })
    }
  }
  return [min, max]
}

function underpaint(doc, l, b, legacy) {
  const fill = l.vectorFill
  const pat = patternPixels(fill, b, patternOrigin(l, fill), doc, false, legacy)
  if (!pat) return
  for (let i = 3; i < pat.length; i += 4) if (pat[i] !== 1) return
  return pat
}

export function outlineEvidence(doc, l, box, src, grid, pixels) {
  // Old Photoshop builds downsample the pattern by one extra mip
  // level. Only select that path if every layer sample agrees.
  for (const legacy of [false, true]) {
    const paint = underpaint(doc, l, box, legacy)
    if (!paint) continue
    const tests = [[], [], []]
    const accepts = ({ offset: i, j, x, y }) => bounds(src, i, 1, paint, i, grid, j, x, y, box.w, null, tests)
    if (!pixels.every(accepts)) continue
    const phases = tests.map((row) => grainSolution(row, box.w, true))
    if (!phases.every((p) => p?.unique)) continue
    const starts = phases.map((p) => p.phase)
    for (const pt of pixels) {
      const { offset: i, x, y, j } = pt
      pt.weights = bounds(src, i, 1, paint, i, grid, j, x, y, box.w, starts)
    }
    if (pixels.some((p) => !p.weights)) continue
    return {
      hint: { legacy, starts, stroke: l.vectorStroke, anchor: l.referencePoint },
      color(pt, k, value) {
        const base = byte(paint, pt.offset + k)
        const [min, max] = pt.weights
        const a = mix(base, value, min)
        // Reject a decision if another admissible weight could alter
        // even one byte. Never infer geometric coverage from the page.
        return a === mix(base, value, max) ? a : NaN
      },
    }
  }
}

export function paintOutlineGrain(src, doc, l, b, hint) {
  const { stroke, anchor, starts, legacy } = hint.outline
  if (stroke !== l.vectorStroke || anchor !== l.referencePoint) return src
  const box = intersection(b, { x: l.left, y: l.top, w: hint.width, h: hint.height })
  if (!box || !box.w || !box.h) return src
  const paint = underpaint(doc, l, box, legacy)
  const fill = stroke.content
  const grid = legacyPlateTable(fill, doc)
  if (!paint || !grid) return src
  const axis =
    fill.align === false ? { x: 0, y: 0, w: doc.width, h: doc.height } : gradientPaintBounds(l, doc)
  const position = gradientIndex(fill, axis)
  for (let v = box.y, t = 0; v < box.y + box.h; v++) {
    for (let u = box.x; u < box.x + box.w; u++, t += 4) {
      const i = 4 * ((v - b.y) * b.w + u - b.x)
      if (!src[i + 3]) continue
      const j = position(u, v),
        x = u - l.left,
        y = v - l.top
      const range = bounds(src, i, 255, paint, t, grid, j, x, y, hint.width, starts)
      if (!range) continue
      for (let k = 0; k < 3; k++) {
        const value = sample(grid[k][j], hint.phases[k], x, y, hint.width)
        const base = byte(paint, t + k)
        const result = mix(base, value, range[0])
        if (result === mix(base, value, range[1])) src[i + k] = result / 255
      }
    }
  }
  return src
}
