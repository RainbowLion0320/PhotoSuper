// Selection features are runs of pixels connected by edges or corners.
// Use half-open intervals so shared edges cancel exactly, including holes.
// Fixed input bounds constrain both memory and the size of exported logs.
import { check, number, surface } from './surface.js'
import { eachComponentTile, samplingDocument } from './compositor.js'
import { displayCanvas } from './color-view.js'
import { encodeLinear } from './precision.js'
import { hexColor, rgbToLab, hueOf } from './colors.js'
import { genericCmyk } from './generic-cmyk.js'
import { clamp01 } from './blend.js'
import { sampledColor } from './paint-color.js'
import { screenRGB } from './paint-space.js'

export const defaultScale = { pixels: 1, length: 1, units: 'px' }
export const scaleFactor = (scale) => scale.length / scale.pixels
const deg = (a) => (a * 180) / Math.PI
export function rulerData(points, scale = defaultScale) {
  check(points?.length === 2 || points?.length === 3, '请先用标尺拖出一条测量线')
  const [a, b, c] = points
  const factor = scaleFactor(scale)
  const angle = (p, q) => Math.atan2(p.y - q.y, q.x - p.x)
  const distance = (p, q) => Math.hypot(q.x - p.x, q.y - p.y)
  const pixels = distance(a, b)
  check(pixels > 1e-9, '测量线起点和终点重合')
  const row = {
    type: 'ruler',
    x: a.x,
    y: a.y,
    endX: b.x,
    endY: b.y,
    pixels,
    length: pixels * factor,
    width: (b.x - a.x) * factor,
    height: (b.y - a.y) * factor,
    angle: deg(angle(a, b)),
  }
  if (c) {
    const n = distance(a, c)
    check(n > 1e-9, '第二条测量线长度为零')
    row.secondLength = n * factor
    row.thirdX = c.x
    row.thirdY = c.y
    row.includedAngle = deg(Math.acos(Math.max(-1, Math.min(1, Math.cos(angle(a, c) - angle(a, b))))))
  }
  return row
}
function components(s, threshold, connectivity) {
  const { width: w, height: h, mask } = s
  check(!mask || mask.length === w * h, '选区覆盖数据尺寸不一致')
  const runs = []
  let above = []
  function root(r) {
    while (r.parent) {
      if (r.parent.parent) r.parent = r.parent.parent
      r = r.parent
    }
    return r
  }
  function merge(a, b) {
    let u = root(a),
      v = root(b)
    if (u === v) return
    if (u.rank < v.rank) [u, v] = [v, u]
    if (u.rank === v.rank) u.rank++
    v.parent = u
  }
  const margin = connectivity === 8 ? 1 : 0
  for (let y = 0; y < h; y++) {
    const current = [],
      offset = y * w
    let start = 0
    for (let x = 0; x < w; ) {
      while (x < w && mask && mask[offset + x] < threshold) x++
      if (x === w) break
      const left = x
      if (!mask) x = w
      else while (x < w && mask[offset + x] >= threshold) x++
      const row = { y, left, right: x, rank: 0, edges: 2 * (x - left + 1) }
      while (start < above.length && above[start].right + margin <= left) start++
      for (let k = start; k < above.length && above[k].left < x + margin; k++) {
        const v = above[k]
        merge(row, v)
        const shared = Math.min(v.right, x) - Math.max(v.left, left)
        if (shared > 0) row.edges -= 2 * shared
      }
      runs.push(row)
      current.push(row)
      check(runs.length <= 1000000, '选区过于零碎，请先平滑或缩小分析范围')
    }
    above = current
  }
  const objects = new Map()
  for (const r of runs) {
    const id = root(r)
    if (!objects.has(id)) {
      check(objects.size < 200000, '选区中独立区域过多，请先清理杂点')
      objects.set(id, { runs: [], count: 0 })
    }
    const group = objects.get(id)
    group.runs.push(r)
    group.count += r.right - r.left
  }
  return [...objects.values()]
}
function grayImage(doc, s) {
  const depth = doc.depth,
    max = depth === 16 ? 32768 : depth === 32 ? 1 : 255
  const Type = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array
  const plane = new Type(s.width * s.height)
  eachComponentTile(
    doc,
    (data, box) => {
      for (let y = 0, j = 0; y < box.h; y++) {
        let p = (box.y + y - s.y) * s.width + box.x - s.x
        for (let x = 0; x < box.w; x++, j += 4) {
          const v =
            depth === 32
              ? 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]
              : 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]
          plane[p++] = !Number.isFinite(v) ? 0 : depth === 32 ? v : Math.round(clamp01(v) * max)
        }
      }
    },
    false,
    s,
  )
  return { plane, max, depth }
}
function measureShape(s, features, scale, gray, summary, histogram) {
  let pixels = 0,
    xs = 0,
    ys = 0,
    left = s.width,
    top = s.height,
    right = 0,
    bottom = 0,
    edges = 0
  let min = Infinity,
    max = -Infinity,
    sum = 0,
    squared = 0,
    coverage = 0
  const n = features.reduce((a, b) => a + b.count, 0)
  const samples = gray ? new gray.plane.constructor(n) : null
  const bins = gray && histogram ? new Uint32Array(256) : null
  for (const group of features)
    for (const run of group.runs) {
      const { y, left: a, right: b } = run,
        len = b - a
      left = Math.min(left, a)
      right = Math.max(right, b)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
      edges += run.edges
      xs += (a + b) * len * 0.5
      ys += (y + 0.5) * len
      if (gray || s.mask) {
        for (let i = s.width * y + a, j = 0; j < len; i++, j++) {
          if (s.mask) coverage += s.mask[i]
          if (!gray) continue
          const v = gray.plane[i]
          samples[pixels + j] = v
          if (v < min) min = v
          if (v > max) max = v
          sum += v
          squared += v * v
          if (bins)
            bins[
              Math.min(255, Math.max(0, Math.floor((256 * v) / (gray.depth === 32 ? 10 : gray.max + 1))))
            ]++
        }
      }
      pixels += len
    }
  const k = scaleFactor(scale)
  const row = {
    type: 'selection',
    count: features.length,
    x: s.x + left,
    y: s.y + top,
    pixels,
    coverage: s.mask ? coverage / 255 : pixels,
    width: (right - left) * k,
    height: (bottom - top) * k,
    area: pixels * k * k,
    perimeter: edges * k,
    circularity: (4 * Math.PI * pixels) / (edges * edges),
    centroidX: s.x + xs / pixels,
    centroidY: s.y + ys / pixels,
  }
  if (!summary) {
    // A centroid can fall in a hole. Every generated marker must belong
    // to the selected object in which it was counted.
    let best = Infinity
    for (const run of features[0].runs) {
      const x = Math.max(run.left, Math.min(run.right - 1, Math.floor(xs / pixels))) + 0.5,
        y = run.y + 0.5
      const d = (x - xs / pixels) ** 2 + (y - ys / pixels) ** 2
      if (d < best) {
        best = d
        row.markerX = s.x + x
        row.markerY = s.y + y
      }
    }
  }
  if (samples) {
    samples.sort()
    row.grayMin = min
    row.grayMax = max
    row.grayMean = sum / pixels
    row.grayMedian = (samples[Math.floor((pixels - 1) / 2)] + samples[Math.floor(pixels / 2)]) * 0.5
    row.grayStdDev = Math.sqrt(Math.max(0, squared / pixels - row.grayMean ** 2))
    row.integratedDensity = sum
    if (bins) row.histogram = Array.from(bins)
  }
  return row
}
export function selectionMeasurements(doc, opts = {}, scale = doc.measureScale || defaultScale, gray = true) {
  const s = doc.selection
  check(
    s && s.x >= 0 && s.y >= 0 && s.x + s.width <= doc.width && s.y + s.height <= doc.height,
    '请先建立有效选区',
  )
  const threshold = number(opts.threshold ?? 128, 1, 255, true)
  const min = number(opts.minPixels ?? 1, 1, 40000000, true)
  const max = number(opts.maxPixels ?? 40000000, min, 40000000, true)
  const groups = components(s, threshold, opts.connectivity ?? 8).filter(
    (g) => g.count >= min && g.count <= max,
  )
  check(groups.length, '没有符合条件的区域，请调整选区阈值或最小面积')
  check(groups.length <= 10000, '单次最多分析 10000 个区域，请提高最小面积')
  check(!(opts.histogram && groups.length > 1024), '带直方图的明细最多 1024 条，请提高最小面积')
  const data = gray ? grayImage(doc, s) : null
  const objects = groups.map((g, i) => ({
    ...measureShape(s, [g], scale, data, false, opts.histogram),
    index: i + 1,
  }))
  const summary =
    objects.length > 1
      ? measureShape(s, groups, scale, data, true, opts.histogram)
      : { ...objects[0], index: undefined }
  return { summary, objects }
}
const asByte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)))
const small = (x) => Math.round(x * 1000) / 1000
function samplerPreview(doc, native) {
  if (doc.mode === 'RGB' || doc.mode === 'Grayscale') {
    const color = sampledColor(doc, native)
    if (color) return screenRGB(doc, color.channels)
  }
  const swatch = surface(1, 1),
    g = swatch.getContext('2d'),
    data = g.createImageData(1, 1)
  data.data.set([...native.map((v) => asByte(doc.depth === 32 ? encodeLinear(v) : v)), 255])
  g.putImageData(data, 0, 0)
  const [r, g2, b] = displayCanvas(doc, swatch).getContext('2d').getImageData(0, 0, 1, 1).data
  return [r, g2, b]
}
export function sampleColors(doc, points, diameter = 1) {
  doc = samplingDocument(doc)
  number(diameter, 1, 101, true)
  check(diameter % 2 === 1, '取样直径需要是奇数')
  const r = diameter >> 1
  return points.map(({ x, y }, i) => {
    const a = Math.floor(x),
      b = Math.floor(y)
    if (a < 0 || b < 0 || a >= doc.width || b >= doc.height)
      return { type: 'sampler', index: i + 1, x, y, outside: true }
    const left = Math.max(0, a - r),
      top = Math.max(0, b - r)
    const width = Math.min(doc.width, a + r + 1) - left,
      height = Math.min(doc.height, b + r + 1) - top
    const bounds = { x: left, y: top, width, height }
    const totals = [0, 0, 0],
      inks = [0, 0, 0, 0]
    let alpha = 0
    eachComponentTile(
      doc,
      (pixels, box) => {
        for (let p = 0; p < pixels.length; p += 4) {
          const weight = pixels[p + 3]
          if (!weight) continue
          alpha += weight
          for (let n = 0; n < 3; n++) totals[n] += weight * pixels[p + n]
        }
      },
      false,
      bounds,
    )
    const native = totals.map((v) => (alpha ? v / alpha : 0))
    const rgb = samplerPreview(doc, native)
    const [red, green, blue] = rgb,
      values = rgb.map((n) => n / 255)
    const hi = Math.max(...values),
      lo = Math.min(...values)
    const hsb = [360 * hueOf(...values), hi ? 100 * (1 - lo / hi) : 0, 100 * hi]
    let lab = rgbToLab(...values).map((v, j) => v * (j ? 128 : 100))
    genericCmyk(...values, inks)
    let components = native
    if (alpha && (doc.mode === 'CMYK' || doc.mode === 'Lab')) {
      const raw = [0, 0, 0, 0]
      eachComponentTile(
        doc,
        (pixels) => {
          for (let p = 0; p < pixels.length; p += 4) {
            const w = pixels[p + 3] / alpha
            for (let j = 0; j < 3; j++) raw[j] += w * pixels[p + j]
            if (pixels.black) raw[3] += w * pixels.black[p >> 2]
          }
        },
        true,
        bounds,
      )
      components = raw
      if (doc.mode === 'CMYK') inks.splice(0, 4, ...raw.map((v) => 1 - v))
      else {
        const neutral = doc.depth === 16 ? 32768 / 65535 : 128 / 255
        lab = [raw[0] * 100, (raw[1] / neutral - 1) * 128, (raw[2] / neutral - 1) * 128]
      }
    }
    const cmyk = inks.map((n) => 100 * clamp01(n))
    const pixelColor = alpha && sampledColor(doc, components)
    return {
      type: 'sampler',
      index: i + 1,
      x,
      y,
      diameter,
      hex: hexColor({ r: red, g: green, b: blue }),
      rgb,
      hsb: hsb.map(small),
      lab: lab.map(small),
      cmyk: cmyk.map(small),
      ink: small(cmyk.reduce((n, x) => n + x, 0)),
      opacity: small((100 * alpha) / (width * height)),
      nativeRgb: native,
      ...(pixelColor && { pixelColor }),
    }
  })
}
export function measureData(doc, options = {}) {
  const scale = options.scale || doc.measureScale || defaultScale
  const kind = options.kind || 'selection'
  if (kind === 'selection') {
    const { summary, objects } = selectionMeasurements(doc, options, scale)
    return objects.length > 1 ? [{ ...summary, summary: true }, ...objects] : objects
  }
  if (kind === 'ruler') return [rulerData(options.points || doc.rulerPoints, scale)]
  if (kind === 'sampler') {
    const points = options.points || doc.samplers
    check(points?.length && points.length <= 256, '请先在画面上添加取样点')
    return sampleColors(doc, points, options.diameter)
  }
  if (kind === 'count') {
    const rows = (doc.countGroups || []).map((g, i) => ({
      type: 'count',
      index: i + 1,
      name: g.name,
      count: g.points.length,
      visible: g.visible,
      color: g.color,
    }))
    check(rows.length, '文档没有计数组')
    return rows
  }
  throw Error('请选择选区、标尺、取样或计数组')
}
