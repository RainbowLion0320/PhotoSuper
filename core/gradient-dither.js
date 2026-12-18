// Older PSDs can contain two different dithers: the saved layer raster and
// the gradient that Photoshop blended into its parent. Only the second one
// is visible through a steep blend mode (especially Hard Mix or Divide).
// Recover the missing row stride and one scalar noise phase per plate from
// exposed paint. Never use reference pixels as output or change layer data.
import { blendIf, grainByte, grainPeriod } from './blend.js'
import {
  classicGraySampler, gradientPixels, gradientSamples, gradientPaintBounds, classicPaintTable, floatGrain,
} from './fills.js'
import { nativeData } from './precision.js'
import { effectKeys, frameBounds } from './styles.js'
import { gradientAxis, gradientIndex } from './gradient-grid.js'
import { detectFramedRamp, paintFramedRamp } from './gradient-frame.js'
import { processCodec, separate } from './process-pixels.js'
import { toLinear } from './colors.js'
import { sample, integerRGBLight } from './working-light.js'
import { detectOpacityPhase, paintOpacityPhase } from './gradient-opacity.js'
import { detectPageGrain } from './gradient-page.js'
import { detectShapeGrain, sameGrainDomain } from './gradient-silhouette.js'
import { paintOutlineGrain } from './gradient-outline.js'

const deviceWord = (v) => Math.round(v * 255 / 128)
const modern = (g, doc) => doc.mode === 'RGB' &&
  ['smooth', 'perceptual', 'linear'].includes(g.interpolationMethod)

function colorRamp(l, doc, levels) {
  const g = l.vectorFill
  const bounds = g.align === false ? { x: 0, y: 0, w: doc.width, h: doc.height } : gradientPaintBounds(l, doc)
  const { ox, oy, vx, vy } = gradientAxis(g, bounds, true)
  const length = vx * vx + vy * vy
  // Legacy scan lines advance a 24-bit normalized coordinate before
  // rounding the result to the 4096-entry paint grid.
  const scale = 1 << 24
  const stepX = vx && vy ? vx / length : Math.round(vx * scale / length) / scale
  const stepY = vx && vy ? vy / length : Math.round(vy * scale / length) / scale
  const table = gradientSamples(g, doc)
  const ink = doc.mode === 'CMYK'
  if (ink && !table.inks) return
  // Modern ramps land on the 15-bit device grid before conversion to
  // 8.8. Reproduce the two sampled transfers used by integer sRGB.
  const transfer = modern(g, doc) && integerRGBLight()[0].encode
  const nonlinear = g.style !== 'linear' && gradientIndex(g, bounds)
  function position(x, y) {
    if (nonlinear) return nonlinear(x, y)
    const t = (x - ox) * stepX + (y - oy) * stepY
    return Math.max(0, Math.min(4096, Math.round((g.reverse ? 1 - t : t) * 4096)))
  }
  function color(x, y, k) {
    const where = position(x, y)
    if (levels) return levels[where]
    const j = 4 * where + k
    if (transfer) return deviceWord(Math.round(32768 * sample(transfer, toLinear(table[j])))) / 256
    const v = 255 * (ink ? 1 - table.inks[j] : table[j])
    if (g.type === 'noise') return Math.round(v * 256) / 256
    // At an exact stop undo only double-precision conversion round-off.
    const fixed = Math.round(v * 256) / 256
    return Math.abs(fixed - v) < 1e-10 ? fixed : v
  }
  return Object.assign(color, { position })
}

// Older grayscale gradients can disagree with their own descriptor by
// one working word per stop. Only accept a correction if it predicts
// every opaque layer byte, including rows excluded from the search.
// No merged color or compositing result participates in this test.
function grayLevels(l, doc, gradient, remaining) {
  const g = l.vectorFill
  if (doc.mode !== 'Grayscale' || (g.interpolationMethod || 'classic') !== 'classic' ||
      g.colorStops.length > 12 || !g.colorStops.every(s => 'k' in s.color && !('c' in s.color))) return
  const key = JSON.stringify([g.smoothness, g.colorStops])
  if (remaining.grays.has(key)) return remaining.grays.get(key)
  const w = l.canvas.width, h = Math.min(l.canvas.height, Math.floor(8192 / w))
  if (w > 1024 || w * h < 1024 || remaining.probes <= 0) return
  remaining.probes--
  const data = l.canvas.getContext('2d').getImageData(0, 0, w, h).data
  const points = []
  for (let i = 0; i < w * h; i++) {
    if (data[4 * i + 3] !== 255) continue
    const x = i % w, y = Math.floor(i / w)
    const v = gradient(l.left + x, l.top + y, 0), frac = v - Math.floor(v)
    if (frac < 0.2 || frac > 0.8) continue
    points.push({ x, y, threshold: Math.ceil(256 * (1 - frac)), high: data[4 * i] > v })
  }
  const result = fit(points, w, new Map(), w)
  if (!result) return
  const { words, at } = classicGraySampler(g)
  const values = words.map(v => [deviceWord(v)])
  const train = [], check = []
  let samples = 0
  for (let i = 0; i < w * h; i++) {
    if (data[4 * i + 3] !== 255) continue
    samples++
    const x = i % w, y = Math.floor(i / w)
    const j = gradient.position(l.left + x, l.top + y)
    const low = data[4 * i] * 256 - grainByte((result.phase + y * w) % grainPeriod + x)
    const v = at(values, j) - low
    // One word is less than two 8.8 steps. The extra margin bounds
    // both Catmull-Rom tangents, even at an interpolation overshoot.
    if (v < -4 || v >= 260) return
    if (v < 4 || v >= 252) (y & 1 ? check : train).push({ j, low })
  }
  function loss(rows) {
    let error = 0
    for (const { j, low } of rows) {
      const distance = at(values, j) - low + 1e-8
      if (distance < 0) error -= distance
      else if (distance >= 256) error += distance - 256
    }
    return error
  }
  if (samples < 1024 || !loss(train) || !loss(check)) return
  for (let pass = 0; pass < 3; pass++) {
    let changed = false
    for (const [i, v] of words.entries()) {
      let best = v, error = Infinity
      const before = values[i][0]
      for (const word of [v, v - 1, v + 1]) {
        if (word < 0 || word > 32768) continue
        values[i][0] = deviceWord(word)
        const cost = loss(train)
        if (cost < error) {
          best = word
          error = cost
        }
      }
      values[i][0] = deviceWord(best)
      if (values[i][0] !== before) changed = true
    }
    if (!changed) break
  }
  if (loss(train) || loss(check)) return
  const levels = Float64Array.from({ length: 4097 }, (_, j) => Math.floor(at(values, j) + 1e-8) / 256)
  remaining.grays.set(key, levels)
  return levels
}

// In a horizontal gradient every row samples the same color. An opaque
// layer byte b with noise n constrains the undithered 8.8 sample to
// [256*b-n, 256*b-n+255]. Intersect these intervals across the *layer*
// (including pixels hidden behind other objects) to recover the original
// device rounding. This never reads a pixel from the merged preview.
function rampColumns(l, doc, gradient, rect, restart, remaining) {
  const g = l.vectorFill
  const { width, height } = rect
  if (!modern(g, doc) || g.style !== 'linear' || (g.angle || 0) % 180 || height < 128 || width < 64) return
  const w = Math.min(l.canvas.width, 1024), h = Math.min(l.canvas.height, 1024)
  if (w * h > remaining.pixels) return
  remaining.pixels -= w * h
  const data = l.canvas.getContext('2d').getImageData(0, 0, w, h).data
  const columns = new Float32Array(w * 3)
  for (let i = 0; i < columns.length; i++)
    columns[i] = gradient(l.left + Math.floor(i / 3), l.top, i % 3)
  const workers = restart ? Math.ceil(height / restart.step) : 1
  const step = Math.ceil(h / workers)
  const low = new Int32Array(w * 3)
  const high = new Int32Array(w * 3).fill(65280)
  const count = new Uint16Array(w * 3)
  for (let start = 0; start < h; start += step) {
    const end = Math.min(start + step, h)
    for (let k = 0; k < 3; k++) {
      const points = []
      for (let y = start; y < Math.min(end, start + 32) && points.length < 2048; y++) {
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4
          if (data[p + 3] !== 255) continue
          const v = columns[3 * x + k], frac = v - Math.floor(v)
          if (frac < 0.2 || frac > 0.8 || Math.abs(data[p + k] - v) > 1) continue
          points.push({ x, y, high: data[p + k] > v, threshold: 256 * (1 - frac) })
        }
      }
      const result = fit(points, w, new Map(), w)
      if (!result) continue
      for (let y = start; y < end; y++) {
        const off = (result.phase + y * w) % grainPeriod
        for (let x = 0; x < w; x++) {
          const p = (y * w + x) * 4, i = 3 * x + k
          if (data[p + 3] !== 255) continue
          const min = 256 * data[p + k] - grainByte(off + x)
          low[i] = Math.max(low[i], min)
          high[i] = Math.min(high[i], min + 255)
          count[i]++
        }
      }
    }
  }
  for (let i = 0; i < columns.length; i++) {
    const first = Math.ceil((low[i] * 128 - 64) / 255)
    const last = Math.floor((high[i] * 128 + 63) / 255)
    if (count[i] < 128 || first > last) continue
    const nearest = Math.round(columns[i] * 32768 / 255)
    const recovered = deviceWord(Math.max(first, Math.min(last, nearest))) / 256
    if (Math.abs(recovered - columns[i]) < 0.5) columns[i] = recovered
  }
  return columns
}

function eligible(l) {
  const g = l.vectorFill
  return g?.dither && g.noisePreSeed == null && (g.type === 'solid' || g.type === 'noise') &&
    (g.style === 'linear' || ['radial', 'angle', 'reflected', 'diamond'].includes(g.style)) &&
    ((l.canvas && !l.forceVector) || l.gradientPhase?.redraw) && !l.vectorStroke?.strokeEnabled &&
    !l.hidden && (g.type === 'noise' || g.colorStops?.length) && !g.opacityStops?.some((s) => s.opacity !== 1)
}

// Separate fitting and validation samples. A few coincidental pixels (or a
// nearly solid ramp) must not enable this path. A failed fit is inexpensive:
// discard candidates as soon as they miss too many bins.
function fit(samples, width, previous, knownStride, minimum = 128, exact = false, closed = false) {
  if (samples.length < minimum) return
  const half = Math.min(64, Math.floor(samples.length / 2))
  const count = half * 2
  const limit = exact ? 0 : Math.floor(half * 0.08)
  const x = new Int32Array(count), row = new Int32Array(count), threshold = new Uint16Array(count)
  const y = new Int32Array(count), above = new Uint8Array(count)
  let high = 0
  for (let i = 0; i < count; i++) {
    const s = samples[Math.floor((2 * (i % half) + (i >= half ? 1 : 0)) * samples.length / count)]
    x[i] = s.x
    y[i] = s.y
    threshold[i] = s.threshold
    above[i] = s.high
    high += s.high
  }
  if (Math.min(high, count - high) < count * 0.1875) return
  function matches(phase) {
    let miss = 0
    for (let i = 0; i < count; i++) {
      const start = phase + row[i]
      const noise = grainByte((start > grainPeriod || (!closed && start === grainPeriod)
        ? start - grainPeriod : start) + x[i])
      if (Number(noise >= threshold[i]) !== above[i] && ++miss > limit) return false
      if (i === half - 1) miss = 0
    }
    return true
  }
  for (let stride = width; stride >= width - 2 && stride > 0; stride--) {
    if (knownStride && stride !== knownStride) continue
    for (let i = 0; i < count; i++) row[i] = y[i] * stride % grainPeriod
    const hint = previous.get(stride)
    if (hint != null && matches(hint)) return { stride, phase: hint }
    let unique
    for (let phase = 0; phase < grainPeriod; phase++) {
      if (matches(phase)) {
        if (exact) {
          if (unique) return
          unique = { stride, phase }
          continue
        }
        previous.set(stride, phase)
        return { stride, phase }
      }
    }
    if (unique) return unique
  }
}

// Legacy multithreaded saves can restart the sequence at equal-height
// horizontal bands. Infer a single phase increment from one color plane.
// Require it to predict the same boundary on the other planes as well.
function bands(doc, rect, gradient, phases, stride) {
  const { left, top, width, height } = rect
  if (doc.mode !== 'RGB' || phases[0] == null || height < 128 || width < 128) return
  const w = Math.min(192, width), h = 12
  const ctx = doc.composite.getContext('2d')
  function read(start, k) {
    const data = ctx.getImageData(left, top + start, w, h).data
    const points = []
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] !== 255) continue
      const x = i % w, y = start + Math.floor(i / w)
      const v = gradient(x + left, y + top, k)
      const low = Math.floor(v), frac = v - low, actual = data[i * 4 + k]
      if (frac < 0.2 || frac > 0.8 || (actual !== low && actual !== low + 1)) continue
      points.push({ x, y, threshold: Math.ceil(256 * (1 - frac)), high: actual !== low })
    }
    return points
  }
  function supports(start, k, phase) {
    if (phases[k] == null) return false
    const rows = read(start, k)
    if (rows.length < 128) return false
    let hit = 0
    for (const s of rows)
      if ((grainByte((phase + s.y * stride) % grainPeriod + s.x) >= s.threshold) === s.high) hit++
    return hit > 0.94 * rows.length
  }
  if (supports(height - h, 0, phases[0])) return
  for (let count = 2; count <= Math.min(8, height / 32); count++) {
    const step = Math.ceil(height / count)
    if (!supports(step - h, 0, phases[0])) continue
    const result = fit(read(step, 0), width, new Map(), stride)
    if (!result || result.phase === phases[0]) continue
    const offset = (result.phase - phases[0] + grainPeriod) % grainPeriod
    if (supports(step, 1, (phases[1] + offset) % grainPeriod) &&
        supports(height - h, 2, (phases[2] + (count - 1) * offset) % grainPeriod))
      return { step, offset }
  }
}

// A blend can selectively brighten just one of a ramp's channels by
// one level. Avoid using those pixels even if they still look like
// plausible dither. Also handle a ramp blended onto another object.
function obscured(l, siblings, x, y, w, h) {
  const mask = new Uint8Array(w * h)
  if (siblings.length > 32) return mask
  // A normal opaque pixel hides the backdrop. Only higher siblings
  // can contaminate it. Keep the conservative test on translucent,
  // masked or non-normal layers.
  const plain = l.blendMode === 'normal' && l.opacity === 1 && (l.fillOpacity ?? 1) === 1 &&
    !l.clipping && (!l.mask || l.mask.fromVectorData) && !blendIf(l.blendingRanges) && !l.effects
  let behind = true, alpha
  for (const layer of siblings) {
    if (layer === l) {
      behind = false
      continue
    }
    if (layer.hidden || !layer.canvas) continue
    const left = Math.max(x, layer.left), top = Math.max(y, layer.top)
    const width = Math.min(x + w, layer.left + layer.canvas.width) - left
    const height = Math.min(y + h, layer.top + layer.canvas.height) - top
    if (width <= 0 || height <= 0) continue
    const ctx = layer.canvas.getContext('2d')
    const a = ctx.getImageData(left - layer.left, top - layer.top, width, height).data
    if (plain && behind)
      alpha ??= l.canvas.getContext('2d').getImageData(x - l.left, y - l.top, w, h).data
    for (let i = 0; i < width * height; i++) {
      const j = (top - y + Math.floor(i / width)) * w + left - x + i % width
      if (a[4 * i + 3] && !(behind && alpha?.[4 * j + 3] === 255)) mask[j] = 1
    }
  }
  return mask
}

function detect(doc, l, history, siblings, remaining) {
  const gradient = colorRamp(l, doc)
  if (!gradient) return
  const left = Math.max(0, l.left), top = Math.max(0, l.top)
  const width = Math.min(l.left + l.canvas.width, doc.width) - left
  const height = Math.min(l.top + l.canvas.height, doc.height) - top
  if (width < 8 || width > 1024 || height < 8 || width * height < 256) return
  const w = Math.min(width, 256), h = Math.min(height, Math.floor(8192 / w))
  const x = left + Math.floor((width - w) / 2), y = top
  const p = doc.composite.getContext('2d').getImageData(x, y, w, h).data
  const occluded = obscured(l, siblings, x, y, w, h)
  const channels = doc.mode === 'CMYK' ? 4 : doc.mode === 'Grayscale' ? 1 : 3
  const ink = channels === 4 && separate(new Float32Array(w * h * 4).fill(1),
    { x, y, w, h, ink: processCodec(doc), document: doc }, doc.composite)
  const phases = [], observed = Array.from({ length: channels }, () => [])
  for (let i = 0; i < w * h; i++) {
    if (occluded[i] || p[4 * i + 3] !== 255) continue
    const col = x + i % w, row = y + Math.floor(i / w)
    // Require the whole color to be exposed. A shared zero in one
    // channel of an overlapping object is not evidence of the ramp.
    const point = []
    for (let k = 0; k < channels; k++) {
      const value = gradient(col, row, k)
      const low = Math.floor(value), frac = value - low
      const actual = ink ? Math.round(255 * (k === 3 ? ink.black[i] : ink[4 * i + k])) : p[4 * i + k]
      if (Math.abs(actual - value) > 1.01) break
      point.push(frac < 0.2 || frac > 0.8 ? null : {
        x: col - left, y: row - top, threshold: Math.ceil(256 * (1 - frac)), high: actual !== low,
      })
    }
    if (point.length === channels)
      for (let k = 0; k < channels; k++) if (point[k]) observed[k].push(point[k])
  }
  let stride
  for (let k = 0; k < channels; k++) {
    const result = fit(observed[k], width, history[k], stride)
    if (result && (!stride || stride === result.stride)) {
      stride = result.stride
      phases[k] = result.phase
    }
  }
  if (stride) {
    const rect = { left, top, width, height }
    const restart = bands(doc, rect, gradient, phases, stride)
    const columns = rampColumns(l, doc, gradient, rect, restart, remaining)
    const levels = grayLevels(l, doc, gradient, remaining)
    // The background save worker preserves graph aliases. Bind the
    // observations to both sources so edits can't reuse stale levels.
    l.gradientPhase = {
      phases, stride, dx: left - l.left, dy: top - l.top, restart,
      canvas: l.canvas, fill: l.vectorFill, columns, levels, width, height,
    }
  }
}

// A classic gradient overlay stores neither the old scan-line phases
// nor a raster of its own. Require a unique explanation of every exposed
// opaque sample in all three channels. Save only the three phases.
function detectOverlay(doc, l, e, remaining) {
  if (l.type !== 'pixel' || !l.canvas || l.mask || l.vectorMask || l.clipping || l.effects.disabled ||
      l.opacity !== 1 || (l.fillOpacity ?? 1) !== 1 || l.blendMode !== 'normal' ||
      e.enabled === false || e.present === false || e.blendMode !== 'normal' ||
      e.noisePreSeed != null || e.align === false || e.gradient?.type !== 'solid' ||
      (e.interpolationMethod || 'classic') !== 'classic' ||
      e.gradient.opacityStops?.some((s) => s.opacity !== 1) ||
      effectKeys.some((k) => k !== 'gradientOverlay' && [l.effects[k]].flat().some(
        (item) => item && item.enabled !== false && item.present !== false))) return
  const { width, height } = l.canvas
  const { left, top } = l
  if (width < 8 || width > 1024 || height < 8 || width * height > 65536 ||
      left < 0 || top < 0 || left + width > doc.width || top + height > doc.height ||
      remaining.pixels < width * height) return
  remaining.pixels -= width * height
  const box = { x: left, y: top, w: width, h: height }
  const ramp = gradientPixels({ ...e, dither: false }, box, frameBounds(l, doc, true), doc, true)
  const src = l.canvas.getContext('2d').getImageData(0, 0, width, height).data
  const dst = doc.composite.getContext('2d').getImageData(left, top, width, height).data
  const opacity = Math.round((e.opacity ?? 1) * 255)
  const phases = []
  for (let k = 0; k < 3; k++) {
    const rows = []
    for (let j = 0; j < width * height; j++) {
      if (src[4 * j + 3] !== 255) continue
      const i = 4 * j + k
      const fixed = Math.round(ramp[i] * 65280)
      const low = Math.floor(fixed / 256)
      const mix = (v) => Math.round((v * opacity + src[i] * (255 - opacity)) / 255)
      const a = mix(low), b = mix(Math.ceil(fixed / 256))
      if (dst[4 * j + 3] !== 255 || (dst[i] !== a && dst[i] !== b)) return
      if (a !== b) rows.push({
        x: j % width, y: Math.floor(j / width), threshold: 256 - (fixed % 256), high: dst[i] === b,
      })
    }
    // Unlike scalar alpha, all three channels must independently pass,
    // with no errors in either half and no second candidate.
    const result = fit(rows, width, new Map(), width, 32, true)
    if (!result || rows.some(({ x, y, threshold, high }) =>
      (grainByte((result.phase + y * width) % grainPeriod + x) >= threshold) !== high)) return
    phases.push(result.phase)
  }
  l.overlayPhase = { phases, canvas: l.canvas, gradient: e.gradient, settings: JSON.stringify(e) }
}

// Older float gradients have no noisePreSeed. An exposed opaque ramp
// can identify its per-plane scan-line start from exact, native floats.
// Reject ambiguous matches and test fresh coordinates away from the first
// row. Only the scalar starts survive, never the samples used to check them.
function detectFloatGradient(doc) {
  const { width, height } = doc
  if (doc.depth !== 32 || doc.recompose || !doc.compatibility.editable ||
      !['RGB', 'Grayscale'].includes(doc.mode) || doc.compositeIncomplete ||
      doc.versionInfo?.hasRealMergedData === false || width > 4096 ||
      width * height < 16 || height < 2) return
  const layer = doc.layers.findLast((item) => !item.hidden)
  const fill = layer?.vectorFill
  if (!fill?.dither || fill.noisePreSeed != null || layer.canvas || layer.clipping ||
      layer.knockout || layer.vectorMask?.paths?.length || layer.vectorStroke?.strokeEnabled ||
      fill.type !== 'solid' || !fill.colorStops?.length || (fill.interpolationMethod || 'classic') !== 'classic' ||
      layer.blendMode !== 'normal' || layer.opacity < 1 || layer.fillOpacity < 1 ||
      layer.mask?.canvas || layer.mask?.defaultColor === 0 || layer.channelBlendingRestrictions?.length) return
  const image = nativeData(doc.composite)
  if (!(image?.data instanceof Float32Array) || image.width !== width || image.height !== height) return
  const { values, transparent } = classicPaintTable(fill, doc)
  if (transparent) return
  const position = gradientIndex(fill, { x: 0, y: 0, w: width, h: height })
  const starts = []
  const count = Math.min(128, width * height)
  const samples = []
  for (let i = 0; i < count; i++) {
    const at = Math.floor((i * (width * height - 1)) / (count - 1))
    if (image.data[4 * at + 3] !== 1) return
    const x = at % width, y = Math.floor(at / width)
    samples.push({ x, row: (y * width) % grainPeriod, base: position(x, y) * 4, target: at * 4 })
  }
  const f = Math.fround
  const channels = doc.mode === 'RGB' ? 3 : 1
  for (let k = 0; k < channels; k++) {
    let start
    for (let p = 0; p < grainPeriod; p++) {
      let i = 0
      for (; i < samples.length; i++) {
        const s = samples[i]
        const n = grainByte(((p + s.row) % grainPeriod) + s.x)
        const v = floatGrain(values[s.base + k], n)
        if (f(1 - f(1 - v)) !== image.data[s.target + k]) break
      }
      if (i !== samples.length) continue
      if (start != null) return
      start = p
    }
    if (start == null) return
    starts.push(start)
  }
  layer.floatGradientPhase = { fill, starts, width, height, mode: doc.mode }
}

export function detectGradientPhases(doc, scan, render) {
  if (doc.depth === 32 && doc.composite) {
    try {
      detectFloatGradient(doc)
    } catch {
      // An invalid or incomplete descriptor cannot be used as a hint.
    }
    return
  }
  try {
    detectPageGrain(doc)
  } catch {
    // Only a fully verified legacy page can carry a grain hint.
  }
  if (!doc.composite || doc.recompose || doc.depth !== 8 || !['RGB', 'Grayscale', 'CMYK'].includes(doc.mode) ||
      doc.width * doc.height > 16777216 || !doc.compatibility.editable) return
  const history = Array.from({ length: 4 }, () => new Map())
  const remaining = { pixels: 4194304, grays: new Map(), probes: 8, shapes: 131072 }
  let budget = 96
  function visit(layers) {
    for (const l of layers) {
      if (budget <= 0) return
      if (l.hidden) continue
      if (l.children) visit(l.children)
      const overlay = doc.mode === 'RGB' && l.effects?.gradientOverlay
      const style = overlay?.length === 1 && overlay[0]?.dither && overlay[0]
      const alpha = doc.mode === 'RGB' && l.vectorFill?.dither &&
        l.vectorFill.opacityStops?.some((s) => s.opacity < 1)
      const framed = doc.mode === 'RGB' && l.vectorFill?.dither && l.vectorStroke?.strokeEnabled &&
        l.vectorStroke.content?.dither
      const outline = l.vectorFill?.type === 'pattern' && l.vectorStroke?.strokeEnabled &&
        l.vectorStroke.content?.dither
      if (l.pageGrain || (!style && !alpha && !framed && !outline && !eligible(l))) continue
      budget--
      try {
        if (style && l.type === 'pixel') detectOverlay(doc, l, style, remaining)
        else if (outline) detectShapeGrain(doc, l, scan, render, remaining)
        else if (alpha) detectOpacityPhase(doc, l, fit, remaining)
        else if (framed || (l.vectorFill?.type === 'noise' && l.vectorFill.addTransparency))
          detectFramedRamp(doc, l, fit, remaining)
        else if (l.vectorFill.type !== 'noise' || doc.mode === 'RGB') {
          detect(doc, l, history, layers, remaining)
          if (!l.gradientPhase) detectShapeGrain(doc, l, scan, render, remaining)
        }
      } catch {
        // An optional compatibility hint must never block opening a document.
      }
    }
  }
  visit(doc.layers)
}

export function applyGradientPhase(src, doc, l, b) {
  const source = l.gradientPhase
  if (!src || !source || (!l.canvas && !source.redraw) || doc.depth !== 8) return src
  if (source.canvas !== l.canvas || source.fill !== l.vectorFill) return src
  if (source.domain && !sameGrainDomain(doc, l, source.domain)) return src
  if (source.redraw && (source.opacity || source.outline)) return src
  if (source.outline) return paintOutlineGrain(src, doc, l, b, source)
  if (source.opacity) return paintOpacityPhase(src, doc, l, b, source)
  if (source.framed) return paintFramedRamp(src, doc, l, b, source)
  if (!eligible(l)) return src
  const gradient = colorRamp(l, doc, source.levels)
  if (!gradient) return src
  const { stride, phases, dx, dy, restart } = l.gradientPhase
  const left = l.left + dx, top = l.top + dy
  for (let i = 0; i < b.w * b.h; i++) {
    if (!src[i * 4 + 3]) continue
    const x = b.x + i % b.w, y = b.y + Math.floor(i / b.w)
    // Row advance can exclude the one-pixel vector border at each
    // end. A short advance must not clip the last painted column.
    if (x < left || y < top || x >= left + source.width || y >= top + source.height) continue
    const offset = restart ? Math.floor((y - top) / restart.step) * restart.offset : 0
    for (let k = 0; k < phases.length; k++) {
      const phase = phases[k]
      if (phase == null) continue
      const plane = k === 3 ? src.black : src
      if (!plane) continue
      const index = k === 3 ? i : i * 4 + k
      const color = source.columns?.[3 * (x - l.left) + k] ?? gradient(x, y, k)
      // Reject painted overrides and never alter the shape's coverage.
      if (Math.abs(plane[index] * 255 - color) > 1.01) continue
      const noise = grainByte((phase + offset + (y - top) * stride) % grainPeriod + x - left)
      const sample = Math.floor(color + noise / 256) / 255
      if (doc.mode === 'Grayscale') src[i * 4 + 1] = src[i * 4 + 2] = sample
      plane[index] = sample
    }
  }
  return src
}
