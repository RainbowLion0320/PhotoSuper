// A dithered shape can be too small to expose any opaque rectangle.
// Use its independently stored straight layer to check the ramp first.
// Then predict the two possible results of source-over and the PSD
// white matte, without trying to invert premultiplied display bytes.
import { outlineEvidence } from './gradient-outline.js'
import { blendIf } from './blend.js'
import { gradientPaintBounds, legacyPlateTable } from './fills.js'
import { gradientIndex } from './gradient-grid.js'
import { grainSolution } from './gradient-page.js'
import { compositePlanes, unpackRows } from './merged.js'
import { straightData, capturedData } from './precision.js'

function plates(doc, scan) {
  if (
    !doc.original ||
    !scan ||
    scan.mode !== 3 ||
    scan.depth !== 8 ||
    doc.width !== scan.width ||
    doc.height !== scan.height ||
    scan.channels < (scan.hasMergedAlpha ? 4 : 3) ||
    doc.width * doc.height * scan.channels > 16777216
  )
    return
  const { list } = compositePlanes(doc.original, scan)
  return list
    .slice(0, scan.hasMergedAlpha ? 4 : 3)
    .map((plane) => unpackRows(plane, doc.width, doc.height, scan.psb))
}

function accepts(doc, l) {
  const stroke = l.vectorStroke
  if (
    stroke?.strokeEnabled &&
    (stroke.fillEnabled === false ||
      l.vectorFill?.type !== 'pattern' ||
      (stroke.opacity ?? 1) !== 1)
  )
    return false
  const g = stroke?.strokeEnabled ? stroke.content : l.vectorFill
  return (
    doc.mode === 'RGB' &&
    doc.depth === 8 &&
    g?.type === 'solid' &&
    g.dither &&
    g.noisePreSeed == null &&
    (g.interpolationMethod || 'classic') === 'classic' &&
    !g.opacityStops?.some((s) => s.opacity !== 1) &&
    !l.mask &&
    !l.clipping &&
    l.transparencyShapesLayer !== false &&
    g.colorStops?.length <= 256 &&
    l.vectorMask?.paths?.length &&
    !l.vectorMask.disable &&
    ((l.canvas && !l.forceVector) || l.gradientPhase?.redraw) &&
    !l.hidden &&
    (l.opacity ?? 1) === 1 &&
    (l.fillOpacity ?? 1) === 1 &&
    !l.knockout &&
    !l.channelBlendingRestrictions?.length &&
    !blendIf(l.blendingRanges)
  )
}

function project(back, src, fraction, alpha) {
  const result = Math.round((back * (255 - fraction) + src * fraction) / 255)
  return 255 - Math.round(((255 - result) * alpha) / 255)
}

export function detectShapeGrain(doc, l, scan, render, remaining) {
  if (!render || !accepts(doc, l) || doc.compositeIncomplete || doc.versionInfo?.hasRealMergedData === false)
    return
  const { width, height } = l.canvas
  const { left, top } = l
  const count = width * height
  if (
    left < 0 ||
    top < 0 ||
    left + width > doc.width ||
    top + height > doc.height ||
    width > 512 ||
    height < 2 ||
    count < 24 ||
    count > 65536 ||
    count > remaining.shapes
  )
    return
  const at = doc.layers.indexOf(l)
  if (
    at < 0 ||
    doc.layers.length > 32 ||
    doc.layers.some(
      (s) => !s.hidden && (s.children || s.effects || s.clipping || s.blendMode !== 'normal' || s.adjustment),
    )
  )
    return
  const stored = straightData(l.canvas) || capturedData(l.canvas)
  if (stored?.data?.BYTES_PER_ELEMENT !== 1 || stored.width !== width || stored.height !== height) return
  remaining.shapes -= count
  const src = stored.data
  const outlined = !!l.vectorStroke?.strokeEnabled
  const fill = outlined ? l.vectorStroke.content : l.vectorFill
  const grid = legacyPlateTable(fill, doc)
  if (!grid) return
  const bounds =
    fill.align === false ? { x: 0, y: 0, w: doc.width, h: doc.height } : gradientPaintBounds(l, doc)
  const position = gradientIndex(fill, bounds)
  const pixels = []
  const source = [[], [], []]
  for (let p = 0; p < count; p++) {
    const offset = p * 4
    const alpha = src[offset + 3]
    if (!alpha) continue
    const x = p % width,
      y = (p - x) / width
    const j = position(x + left, y + top)
    if (!outlined)
      for (let k = 0; k < 3; k++) {
        const v = grid[k][j],
          low = v >> 8,
          high = src[offset + k] === low + 1
        const threshold = 256 - (v & 255)
        if (high ? threshold === 256 : src[offset + k] !== low) return
        if (threshold < 256) source[k].push({ x, y, threshold, high })
      }
    pixels.push({ x, y, offset, j, alpha })
  }
  if (pixels.length < 24) return
  const box = { x: left, y: top, w: width, h: height }
  const edge = outlined && outlineEvidence(doc, l, box, src, grid, pixels)
  if (outlined ? !edge : !source.every((row) => grainSolution(row, width, true)?.unique)) return
  const merged = (remaining.merged ??= plates(doc, scan))
  if (!merged) return
  const below = render(doc, box, doc.layers.slice(0, at))
  const above = render(doc, box, doc.layers.slice(at + 1))
  const tests = [[], [], []]
  for (const pt of pixels) {
    const { x, y, offset, j, alpha } = pt
    if (above[offset + 3] !== 0) return
    const address = (top + y) * doc.width + left + x
    const total = alpha + Math.round(below[offset + 3] * (255 - alpha))
    if (total !== (merged[3]?.[address] ?? 255)) return
    const fraction = Math.round((255 * alpha) / total)
    for (let k = 0; k < 3; k++) {
      const actual = merged[k][address],
        v = grid[k][j]
      const back = Math.round(255 * below[offset + k])
      const display = (n) => project(back, edge ? edge.color(pt, k, n) : n, fraction, total)
      const low = display(v >> 8)
      const high = display((v + 255) >> 8)
      if (low !== actual && high !== actual) return
      if (low !== high) tests[k].push({ x, y, threshold: 256 - (v & 255), high: actual === high })
    }
  }
  if (tests.some((t) => t.length < 10)) return
  const result = tests.map((t) => grainSolution(t, width, true))
  if (result.some((r) => !r) || !result.some((r) => r.unique) || (edge && result.some((r) => !r.unique)))
    return
  l.gradientPhase = {
    phases: result.map((r) => r.phase),
    stride: width,
    dx: 0,
    dy: 0,
    width,
    height,
    fill: l.vectorFill,
    outline: edge?.hint,
    canvas: l.canvas,
    domain: { x: left, y: top, width: doc.width, height: doc.height, path: l.vectorMask },
  }
}

export function sameGrainDomain(doc, l, domain) {
  // An ambiguous channel predicts the same exposed bytes only on the
  // original backdrop. A changed layer stack gets a fresh normal render.
  return (
    accepts(doc, l) &&
    domain.width === doc.width &&
    domain.height === doc.height &&
    domain.path === l.vectorMask &&
    domain.x === l.left &&
    domain.y === l.top &&
    doc.baseCount === doc.layers.length &&
    doc.layers.every((s) => !s.fields?.some((k) => k !== 'name'))
  )
}
