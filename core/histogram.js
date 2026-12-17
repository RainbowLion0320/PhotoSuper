// Traverse the actual document-space composite in bounded tiles. Never
// downscale the image to estimate clipping or discard the original K plane.
import { eachComponentTile } from './compositor.js'
import { check, number } from './surface.js'
import { maxSample } from './channel-bytes.js'
import { plateSamples } from './channels.js'
import { selectionWeight } from './selection-mask.js'
import { chartFor, singleTone } from './curve-edit.js'
import { lum, clamp01 } from './blend.js'
const byte = (x) => Math.round(clamp01(x) * 255)
const bins = () => new Float64Array(256)
const grayMode = (mode) => singleTone(mode) || mode === 'Bitmap' || mode === 'Multichannel'
export function histogramSource(d, source = 'image', id) {
  if (source === 'image') return d
  check(['layer', 'through', 'below'].includes(source) && id != null, '需要图层和有效的直方图来源')
  function cut(layers) {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i]
      if (l.id === id) {
        if (source === 'layer') {
          check(!l.adjustment, '请选择像素、文字、形状、智能对象或组来统计单层')
          return [{ ...l, hidden: false, clipping: false, blendMode: 'normal' }]
        }
        return layers.slice(0, i + Number(source === 'through'))
      }
      const children = l.children && cut(l.children)
      if (children) return source === 'layer' ? children : [...layers.slice(0, i), { ...l, children }]
    }
  }
  const layers = cut(d.layers)
  check(layers, '直方图来源图层不存在')
  if (layers.length === d.layers.length && layers.every((l, i) => l === d.layers[i])) return d
  return { ...d, layers, recompose: true, composite: null, baseCount: 0 }
}
function newStats(key) {
  return { key, bins: bins(), count: 0, under: 0, over: 0, minimum: Infinity, maximum: -Infinity }
}
function add(row, x, w) {
  if (!Number.isFinite(x)) return
  row.bins[byte(x)] += w
  row.count += w
  row.minimum = Math.min(row.minimum, x)
  row.maximum = Math.max(row.maximum, x)
  if (x < 0) row.under += w
  if (x > 1) row.over += w
}
export function histogramStats(a, low = 0, high = 255) {
  number(low, 0, 255, true)
  number(high, low, 255, true)
  let n = 0,
    sum = 0,
    squares = 0,
    total = 0,
    cumulative = 0,
    first = null,
    last = null
  for (let i = 0; i < 256; i++) {
    const t = a[i]
    if (!t) continue
    total += t
    if (i <= high) cumulative += t
    if (i < low || i > high) continue
    first ??= i
    last = i
    n += t
    sum += i * t
    squares += i * i * t
  }
  const mean = n ? sum / n : null
  let median = null,
    seen = 0
  if (n)
    for (let i = low; i <= high; i++)
      if ((seen += a[i]) >= n / 2) {
        median = i
        break
      }
  return {
    low,
    high,
    total,
    count: n,
    first,
    last,
    mean,
    median,
    deviation: n ? Math.sqrt(Math.max(0, squares / n - mean * mean)) : null,
    percentile: total ? (100 * cumulative) / total : 0,
    percent: total ? (100 * n) / total : 0,
  }
}
export function histogramData(doc, options = {}) {
  const { id, source = 'image', plate, weighted = false } = options
  const d = histogramSource(doc, source, id)
  const use = options.selection !== false && !!doc.selection
  const selection = use ? doc.selection : null
  const mode = grayMode(d.mode) ? 'Grayscale' : d.mode
  const names = { ...chartFor(mode) }
  const keys = Object.keys(names)
  const gray = mode === 'Grayscale',
    cmyk = mode === 'CMYK',
    lab = mode === 'Lab'
  const table = Object.fromEntries(keys.map((key) => [key, newStats(key)]))
  const components = lab || gray ? keys : keys.slice(1)
  const rows = components.map((k) => table[k])
  const light = !lab && !gray ? newStats('luminosity') : null
  if (light) {
    table.luminosity = light
    names.luminosity = '明度'
  }
  const neutral = mode === 'RGB' ? { sum: [0, 0, 0], weight: 0 } : null
  const alpha = (table.alpha = newStats('alpha'))
  names.alpha = '不透明度'
  let plateData, spot, maximum
  if (plate != null) {
    check(source === 'image', '附加通道独立于图层，请使用整幅图像')
    check(doc.plates?.length, '当前图像没有额外的 Alpha 或专色通道')
    number(plate, 0, doc.plates.length - 1, true)
    plateData = plateSamples(doc, plate)
    spot = table.plate = newStats('plate')
    names.plate = doc.plates[plate].name || '附加通道'
    maximum = maxSample(doc.depth)
  }
  let pixels = 0,
    visible = 0
  const parts = options.region
  if (parts) {
    number(parts.x, 0, d.width - 1, true)
    number(parts.y, 0, d.height - 1, true)
    number(parts.width, 1, d.width - parts.x, true)
    number(parts.height, 1, d.height - parts.y, true)
  }
  const region = parts || selection || undefined
  eachComponentTile(
    d,
    (data, b) => {
      for (let y = b.y, j = 0; y < b.y + b.h; y++)
        for (let x = b.x; x < b.x + b.w; x++, j++) {
          const p = j * 4
          const area = selection ? selectionWeight(selection, x, y) / 255 : 1
          if (area <= 0) continue
          pixels++
          const opacity = data[p + 3]
          add(alpha, opacity, area)
          if (spot) add(spot, plateData[d.width * y + x] / maximum, area)
          if (!(opacity > 0)) continue
          visible++
          const weight = weighted ? area * clamp01(opacity) : area
          const r = data[p],
            g = data[p + 1],
            v = data[p + 2]
          if (gray) {
            add(rows[0], lum(r, g, v), weight)
            continue
          }
          add(rows[0], r, weight)
          add(rows[1], g, weight)
          add(rows[2], v, weight)
          if (cmyk) add(rows[3], data.black[j], weight)
          if (light) {
            const l = lum(r, g, v) * (cmyk ? data.black[j] : 1)
            add(light, l, weight)
            if (neutral && l > 0.12 && l < 0.88) {
              const chroma = Math.max(r, g, v) - Math.min(r, g, v)
              const w = weight * Math.max(0, 1 - chroma / 0.33) ** 3 * (1 - Math.abs(l - 0.5) * 2) ** 2
              neutral.weight += w
              neutral.sum[0] += w * r
              neutral.sum[1] += w * g
              neutral.sum[2] += w * v
            }
          }
        }
    },
    true,
    region,
  )
  if (!gray && !lab) {
    const combined = table[keys[0]]
    for (const row of rows) {
      for (let j = 0; j < 256; j++) combined.bins[j] += row.bins[j] / rows.length
      combined.count += row.count / rows.length
      combined.under += row.under / rows.length
      combined.over += row.over / rows.length
      combined.minimum = Math.min(combined.minimum, row.minimum)
      combined.maximum = Math.max(combined.maximum, row.maximum)
    }
  }
  for (const item of Object.values(table)) {
    if (!item.count) item.minimum = item.maximum = null
    item.stats = histogramStats(item.bins)
  }
  const midpoint = neutral?.weight ? neutral.sum.map((v) => (255 * v) / neutral.weight) : null
  return {
    mode,
    depth: d.depth,
    source,
    id,
    selection: use,
    weighted,
    pixels,
    visible,
    components,
    keys,
    names,
    table,
    midpoint,
  }
}

export function sampleTone(source, x, y, radius = 0) {
  const px = number(Math.floor(x), 0, source.width - 1, true),
    py = number(Math.floor(y), 0, source.height - 1, true)
  number(radius, 0, 50, true)
  const x0 = Math.max(0, px - radius),
    y0 = Math.max(0, py - radius)
  const region = {
    x: x0,
    y: y0,
    width: Math.min(source.width, px + radius + 1) - x0,
    height: Math.min(source.height, py + radius + 1) - y0,
  }
  const result = histogramData(source, { region, weighted: true, selection: false })
  check(result.visible > 0, '该点完全透明，请选择图像中的可见位置')
  const tones = Object.fromEntries(result.keys.map((k) => [k, Math.round(result.table[k].stats.mean)]))
  if (result.table.luminosity) tones[result.keys[0]] = Math.round(result.table.luminosity.stats.mean)
  return tones
}

export function histogramSummary(data, { low = 0, high = 255, channel, bins: include = false } = {}) {
  const { table, ...info } = data
  if (channel) check(Object.hasOwn(table, channel), '当前图像没有该通道')
  const selected = channel ? [channel] : Object.keys(table)
  return {
    ...info,
    channels: Object.fromEntries(
      selected.map((key) => {
        const { bins, stats, ...row } = table[key]
        return [
          key,
          {
            ...row,
            ...(low === 0 && high === 255 ? stats : histogramStats(bins, low, high)),
            ...(include ? { bins: Array.from(bins) } : {}),
          },
        ]
      }),
    ),
  }
}
