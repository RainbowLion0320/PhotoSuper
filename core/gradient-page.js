// In older PSDs a full-canvas gradient can have two independent noise
// sequences, one in its layer record and one at flattening. The sequence
// starts are absent from the descriptor. Only accept a solution which
// predicts *every* file sample, not a best-fit or a cached image. A small
// canvas may admit several starts, equivalent only on this exact domain.
import { blendIf, grainByte, grainPeriod } from './blend.js'
import { gradientPaintBounds, legacyPlateTable } from './fills.js'
import { gradientIndex } from './gradient-grid.js'
import { maskPlane } from './planes.js'
import { nativeData } from './precision.js'
import { originalInks, separatedMode } from './process-pixels.js'

function samples(doc, canvas, layer) {
  if (!canvas || canvas.width !== doc.width || canvas.height !== doc.height) return
  const max = doc.depth === 16 ? 65535 : 255
  const source = nativeData(canvas)
  if (!source && doc.depth !== 8) return
  const pixels = source?.data || canvas.getContext('2d').getImageData(0, 0, doc.width, doc.height).data
  if (doc.depth === 16 && !(pixels instanceof Uint16Array)) return
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== max) return
  if (separatedMode(doc)) {
    const inks = originalInks(doc, canvas, layer)
    if (inks) return (k, p) => inks.plates[k][p]
    return
  }
  return (k, p) => pixels[4 * p + k]
}

const level = (v, word) => (word ? (v * 128) / 255 : v / 256)
const raw = (v, word) => (word ? 2 * v - (v > 16384 ? 1 : 0) : v)
const noiseAt = (phase, x, y, w) => grainByte(((phase + y * w) % grainPeriod) + x)
function findStart(grid, positions, width, read, k, word) {
  const tests = []
  for (let p = 0; p < positions.length; p++) {
    const v = level(grid[positions[p]], word)
    const lo = Math.floor(v)
    const actual = read(k, p)
    const high = actual === raw(lo + 1, word)
    if (!high && actual !== raw(lo, word)) return
    const threshold = Math.ceil((lo + 1 - v) * 256)
    if (threshold >= 256) {
      if (high) return
      continue
    }
    const x = p % width
    tests.push({ x, y: (p - x) / width, threshold, high })
  }
  return grainSolution(tests, width)?.phase
}

export function grainSolution(tests, width, unique = false) {
  // Check a rare decision first, and bound the cost of an almost
  // constant ramp with sparse inconsistencies across a large canvas.
  if (!tests.length) return { phase: 0, unique: false }
  let best = 0
  const odds = ({ threshold, high }) => (high ? 256 - threshold : threshold)
  for (let i = 1; i < tests.length; i++) if (odds(tests[i]) < odds(tests[best])) best = i
  ;[tests[0], tests[best]] = [tests[best], tests[0]]
  let budget = 1048576
  let found
  outer: for (let phase = 0; phase < grainPeriod; phase++) {
    for (let j = 0; j < tests.length; j++) {
      if (--budget < 0) return
      const s = tests[j]
      const high = noiseAt(phase, s.x, s.y, width) >= s.threshold
      if (high !== s.high) continue outer
    }
    if (!unique) return { phase, unique: false }
    if (found != null) return { phase: found, unique: false }
    found = phase
  }
  if (found != null) return { phase: found, unique: true }
}

function fullBounds(doc, l) {
  const b = gradientPaintBounds(l, doc)
  return b.x === 0 && b.y === 0 && b.w === doc.width && b.h === doc.height
}

export function detectPageGrain(doc) {
  const { width, height, depth, mode } = doc
  if (
    doc.recompose ||
    !doc.compatibility?.editable ||
    doc.compositeIncomplete ||
    !doc.composite ||
    doc.versionInfo?.hasRealMergedData === false ||
    ![8, 16].includes(depth) ||
    width > 4096 ||
    height < 2 ||
    width * height < 16 ||
    width * height > 262144
  )
    return
  const l = doc.layers.findLast((item) => !item.hidden)
  const fill = l?.vectorFill
  if (
    !fill?.dither ||
    fill.noisePreSeed != null ||
    fill.type !== 'solid' ||
    !fill.colorStops?.length ||
    fill.colorStops.length > 256 ||
    (fill.interpolationMethod || 'classic') !== 'classic' ||
    fill.opacityStops?.some((s) => s.opacity !== 1) ||
    l.forceVector ||
    l.clipping ||
    l.vectorMask ||
    l.vectorStroke?.strokeEnabled ||
    l.vectorStroke?.fillEnabled === false ||
    l.knockout ||
    l.effects ||
    l.blendMode !== 'normal' ||
    l.opacity < 1 ||
    l.fillOpacity < 1 ||
    l.channelBlendingRestrictions?.length ||
    blendIf(l.blendingRanges) ||
    (l.canvas && (l.left || l.top)) ||
    !fullBounds(doc, l)
  )
    return
  const b = { x: 0, y: 0, w: width, h: height, depth }
  if (maskPlane(l, b)?.some((v) => v !== 1)) return
  const merged = samples(doc, doc.composite, false)
  const layer = l.canvas && samples(doc, l.canvas, true)
  if (!merged || (l.canvas && !layer)) return
  const grid = legacyPlateTable(fill, doc)
  if (!grid) return
  const index = gradientIndex(fill, b)
  const positions = Uint16Array.from({ length: width * height }, (_, p) =>
    index(p % width, Math.floor(p / width)),
  )
  if (positions.every((v) => v === positions[0])) return
  const starts = []
  for (let k = 0; k < grid.length; k++) {
    // The layer cache is a separate check, not a source of painted values.
    if (layer && findStart(grid[k], positions, width, layer, k, depth === 16) == null) return
    const start = findStart(grid[k], positions, width, merged, k, depth === 16)
    if (start == null) return
    starts.push(start)
  }
  l.pageGrain = { fill, canvas: l.canvas, starts, width, height, mode, depth }
}

const tables = new WeakMap()
export function pageGrainPixels(doc, l, b) {
  const hint = l.pageGrain
  if (
    !hint ||
    hint.fill !== l.vectorFill ||
    hint.canvas !== l.canvas ||
    hint.mode !== doc.mode ||
    hint.depth !== doc.depth ||
    hint.width !== doc.width ||
    hint.height !== doc.height ||
    l.left ||
    l.top ||
    l.vectorMask ||
    l.vectorStroke?.strokeEnabled ||
    (l.forceVector && !hint.redraw) ||
    !fullBounds(doc, l)
  )
    return
  const { fill, starts, width, height, depth } = hint
  if (!tables.has(hint)) tables.set(hint, legacyPlateTable(fill, doc))
  const grid = tables.get(hint)
  const index = gradientIndex(fill, { x: 0, y: 0, w: width, h: height })
  const word = depth === 16
  const max = word ? 65535 : 255
  const output = new Float32Array(b.w * b.h * 4)
  if (separatedMode(doc)) output.black = new Float32Array(b.w * b.h).fill(1)
  for (let y = b.y, p = 0; y < b.y + b.h; y++)
    for (let x = b.x; x < b.x + b.w; x++, p++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const j = index(x, y)
      for (let k = 0; k < starts.length; k++) {
        const n = noiseAt(starts[k], x, y, width)
        const v = raw(Math.floor(level(grid[k][j], word) + n / 256), word) / max
        if (k === 3) output.black[p] = v
        else output[4 * p + k] = v
      }
      if (starts.length === 1) output[4 * p + 1] = output[4 * p + 2] = output[4 * p]
      output[4 * p + 3] = 1
    }
  return output
}
