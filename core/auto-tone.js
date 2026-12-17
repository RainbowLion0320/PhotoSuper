import { sampleGradient } from './gradient-sample.js'
import { samplePhoto } from './photo-sample.js'
import { matchHues } from './hue-action.js'
import { histogramData, histogramSource } from './histogram.js'
import { check, number } from './surface.js'
import { linearMap, levelKeys } from './curve-record.js'
export const automaticMethods = {
  contrast: '自动对比度',
  tone: '自动色调',
  color: '自动颜色',
  balance: '增强亮度和对比度',
  equalize: '色调均化',
}
export function toneSource(doc, operation) {
  const old = operation.op === 'editAdjustment'
  return histogramSource(
    doc,
    old ? 'below' : operation.above != null ? 'through' : 'image',
    old ? operation.id : operation.above,
  )
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export function clipLevels(bins, shadows = 0.1, highlights = 0.1) {
  const total = bins.reduce((a, b) => a + b, 0)
  const cutoff = (percent, start, delta) => {
    const threshold = (percent * total) / 100
    let i = start,
      t = 0
    while (i >= 0 && i <= 255) {
      t += bins[i]
      if (t > threshold) break
      i += delta
    }
    return i
  }
  const lo = cutoff(shadows, 0, 1),
    hi = cutoff(highlights, 255, -1)
  return lo < hi ? [lo, hi] : [0, 255]
}
export function midtoneGamma(level, lo = 0, hi = 255, goal = 128) {
  const t = (level - lo) / (hi - lo)
  if (t <= 0 || t >= 1 || !Number.isFinite(t)) return 1
  return clamp(Math.round((100 * Math.log(t)) / Math.log(goal / 255)) / 100, 0.1, 9.99)
}
function equalization(row) {
  const { bins, stats } = row
  if (stats.first === stats.last) return linearMap()
  const n = stats.total - bins[stats.first]
  let sum = -bins[stats.first]
  return Array.from(bins, (t) => clamp(Math.round(255 * ((sum += t) / n)), 0, 255))
}
export function autoTone(data, kind, options = {}) {
  const {
    method = 'contrast',
    shadows = 0.1,
    highlights = 0.1,
    black = 0,
    white = 255,
    gray = 128,
    channel,
  } = options
  check(Object.hasOwn(automaticMethods, method), '不支持的自动调整方法')
  check(kind === 'curves' || kind === 'levels', '自动调整仅用于曲线或色阶')
  check(method !== 'equalize' || kind === 'curves', '色调均化需要曲线图层')
  check(data.visible > 0, '没有可统计的可见像素')
  number(shadows, 0, 49.99)
  number(highlights, 0, 49.99)
  number(black, 0, 254, true)
  number(white, black + 1, 255, true)
  number(gray, 1, 254, true)
  const { keys, table, mode, midpoint } = data
  const master = keys[0]
  const perChannel = method === 'tone' || method === 'color'
  check(method !== 'color' || mode === 'RGB', '自动颜色需要 RGB 文档')
  if (channel) check(keys.includes(channel), '自动调整的目标通道不适用于当前图像')
  const names = channel
    ? [channel]
    : perChannel && keys.length > 1 && mode !== 'Lab'
      ? keys.slice(1)
      : [master]
  const settings = {},
    curves = {},
    maps = {}
  for (const key of names) {
    const row = table[key]
    if (method === 'equalize') {
      maps[key] = equalization(row)
      continue
    }
    const [lo, hi] = clipLevels(row.bins, shadows, highlights)
    const n = keys.indexOf(key) - 1
    const m = method === 'balance' ? row.stats.median : method === 'color' && n >= 0 ? midpoint?.[n] : null
    const pos = (m - lo) / (hi - lo)
    const hasMid = m != null && pos > 0.04 && pos < 0.96
    const gamma = hasMid ? midtoneGamma(m, lo, hi, gray) : 1
    if (kind === 'levels') {
      const values = [lo, hi, black, white, gamma]
      levelKeys.forEach((k, i) => (settings[key + '.' + k] = values[i]))
    } else {
      const points = [[lo, black]]
      if (hasMid && Math.round(m) > lo && Math.round(m) < hi)
        points.push([Math.round(m), Math.round(black + ((white - black) * gray) / 255)])
      points.push([hi, white])
      curves[key] = points
    }
  }
  if (kind === 'levels') return { kind, settings }
  return method === 'equalize' ? { kind, curveMode: 'pencil', maps } : { kind, curveMode: 'points', curves }
}
export function toneParameters(doc, op) {
  check(
    op.library === undefined && op.channel === undefined,
    '外部预设需要先在项目中读取，控制台可直接填写通道参数',
  )
  if (op.auto === undefined) return op
  check(
    !op.points && !op.curves && !op.maps && !op.curveMode && !op.settings,
    '自动校正和手动参数请分步骤执行',
  )
  check(op.auto && typeof op.auto === 'object' && !Array.isArray(op.auto), '请提供自动校正方法')
  if (op.auto.method === 'gradient') {
    check(op.kind === 'gradient map' && !op.gradient, '取样渐变仅用于渐变映射，不能同时提供渐变参数')
    return { ...op, gradient: sampleGradient(toneSource(doc, op), op.auto.count) }
  }
  if (op.auto.method === 'neutralize' || (op.kind === 'photo filter' && op.auto.method === 'sample')) {
    check(op.kind === 'photo filter', '中和偏色需要照片滤镜调整图层')
    return { ...op, settings: samplePhoto(toneSource(doc, op), op.auto).settings }
  }
  if (op.auto.method === 'dominant' || op.auto.method === 'sample') {
    check(op.kind === 'hue/saturation', '按颜色自动调整需要色相 / 饱和度')
    return { ...op, settings: matchHues(toneSource(doc, op), op.auto) }
  }
  return { ...op, ...autoTone(histogramData(toneSource(doc, op)), op.kind, op.auto) }
}
