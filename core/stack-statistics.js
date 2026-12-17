// Stack statistics operate on unassociated values. A transparent sample
// contributes no observation. Alpha is the union of the contributors.
import { check, number } from './surface.js'
import { renderTile } from './compositor.js'
import { attachData } from './precision.js'
import { separatedMode } from './process-pixels.js'
import { processImage } from './component-edit.js'
import { sampleType, maxSample } from './channel-bytes.js'
import { pixelsToCanvas } from './field-pixels.js'
import { toSRGB } from './colors.js'
import { stackSample, stackRenderer } from './stack-native-pixels.js'

export const stackLabels = {
  none: '无',
  entropy: '熵',
  kurtosis: '峰度',
  maximum: '最大值',
  mean: '平均值',
  median: '中间值',
  minimum: '最小值',
  range: '范围',
  skewness: '偏度',
  standardDeviation: '标准差',
  summation: '总和',
  variance: '方差',
  percentile: '百分位',
  sigmaMean: '剔除异常值后平均',
  mad: '绝对中位差',
  rms: '均方根',
  count: '样本数',
}
export const stackModes = Object.keys(stackLabels)
export function stackSettings(o = {}) {
  const mode = o.mode ?? 'median'
  check(stackModes.includes(mode), '无法识别堆栈模式')
  const result = { mode }
  if (mode === 'none') return result
  if (mode === 'percentile') result.percentile = number(o.percentile ?? 50, 0, 100)
  if (mode === 'sigmaMean') {
    result.sigma = number(o.sigma ?? 2, 0.1, 12)
    result.iterations = number(o.iterations ?? 3, 1, 10, true)
  }
  result.gain = number(o.gain ?? 1, 0, 10000)
  result.offset = number(o.offset ?? 0, -10000, 10000)
  return result
}

function quantile(a, n, p) {
  // In-place selection for small, frequently nearly-sorted samples. Recover
  // the next rank from the upper partition for even counts or interpolation.
  const pos = p * (n - 1)
  const k = Math.floor(pos)
  let left = 0,
    right = n - 1
  while (right > left) {
    let i = left,
      j = right
    const mid = a[(left + right) >> 1]
    while (i <= j) {
      while (a[i] < mid) i++
      while (a[j] > mid) j--
      if (i <= j) {
        const t = a[i]
        a[i++] = a[j]
        a[j--] = t
      }
    }
    if (k <= j) right = j
    else if (k >= i) left = i
    else break
  }
  if (k === pos) return a[k]
  let next = Infinity
  for (let j = k + 1; j < n; j++) if (a[j] < next) next = a[j]
  return a[k] + (next - a[k]) * (pos - k)
}

export function statistic(a, n, o) {
  if (!n) return 0
  const kind = o.mode
  if (kind === 'count') return n
  if (kind === 'median' || kind === 'percentile')
    return quantile(a, n, kind === 'percentile' ? o.percentile / 100 : 0.5)
  if (kind === 'mad') {
    const m = quantile(a, n, 0.5)
    for (let j = 0; j < n; j++) a[j] = Math.abs(a[j] - m)
    return quantile(a, n, 0.5)
  }
  if (kind === 'maximum' || kind === 'minimum' || kind === 'range') {
    let low = a[0],
      high = low
    for (let i = 1; i < n; i++) {
      const x = a[i]
      if (x < low) low = x
      if (x > high) high = x
    }
    return kind === 'range' ? high - low : kind === 'maximum' ? high : low
  }
  if (kind === 'entropy') {
    const samples = n
    let bits = 0
    for (let j = 0; j < n; j++) {
      let k = 1
      for (let i = j + 1; i < n; i++)
        if (a[i] === a[j]) {
          k++
          const t = a[i]
          a[i] = a[--n]
          a[n] = t
          i--
        }
      bits += k * Math.log2(k)
    }
    return Math.log2(samples) - bits / samples
  }
  if (kind === 'rms') {
    let energy = 0
    for (let j = 0; j < n; j++) energy += a[j] * a[j]
    return Math.sqrt(energy / n)
  }
  let total = 0
  for (let j = 0; j < n; j++) total += a[j]
  const mean = total / n
  if (kind === 'mean') return mean
  if (kind === 'summation') return total
  if (kind === 'sigmaMean') {
    let m = mean
    for (let it = 0; it < o.iterations && n > 2; it++) {
      let squares = 0
      for (let j = 0; j < n; j++) squares += (a[j] - m) ** 2
      const limit = o.sigma * Math.sqrt(squares / (n - 1))
      let size = 0,
        sum = 0
      for (let j = 0; j < n; j++)
        if (Math.abs(a[j] - m) <= limit) {
          a[size++] = a[j]
          sum += a[j]
        }
      if (!size || size === n) break
      m = sum / size
      n = size
    }
    return m
  }
  if (n < 2) return 0
  let squares = 0,
    cubes = 0,
    fourth = 0
  for (let j = 0; j < n; j++) {
    const v = a[j] - mean,
      k = v * v
    squares += k
    cubes += k * v
    fourth += k * k
  }
  const variance = squares / (n - 1)
  if (kind === 'variance') return variance
  if (kind === 'standardDeviation') return Math.sqrt(variance)
  if (!variance) return 0
  if (kind === 'kurtosis') return fourth / (n - 1) / (variance * variance)
  if (kind === 'skewness') return cubes / (n - 1) / (variance * Math.sqrt(variance))
  throw Error('未知统计方法')
}

function observations(doc) {
  const rows = []
  for (const l of doc.layers) {
    if (l.hidden) continue
    if (l.clipping) {
      check(rows.length, '剪贴图层缺少下方的照片')
      rows.at(-1).push(l)
    } else {
      check(!l.adjustment, '请把未剪贴的调整图层和需要调整的照片编入一组')
      rows.push([l])
    }
  }
  check(rows.length >= 1 && rows.length <= 512, '统计需要 1 到 512 个可见源图层')
  return rows
}
export function renderStack(doc, options, { native = false } = {}) {
  check(!doc.fixedChannels, '统计需要分层文档')
  const rows = observations(doc)
  const o = stackSettings(options)
  check(o.mode !== 'none', '请选择堆栈模式')
  const { width, height, depth } = doc
  const Type = sampleType(depth),
    max = maxSample(depth)
  const out = { width, height, data: new Type(width * height * 4) }
  const channels = doc.mode === 'CMYK' ? 4 : doc.mode === 'Grayscale' ? 1 : 3
  const process = separatedMode(doc)
  const renderer = native ? stackRenderer(doc, o.mode, statistic) : null
  const samples = renderer?.count ?? channels
  // Photoshop 27.4 presents these statistics as light intensities in
  // integer sRGB documents. The statistics themselves stay unencoded.
  const encodeResult =
    doc.mode === 'RGB' &&
    (depth === 8 || depth === 16) &&
    (!doc.profile || /^sRGB(?:$| IEC61966-2\.1$)/i.test(doc.profile.name)) &&
    ['variance', 'standardDeviation', 'skewness'].includes(o.mode)
  const planes = process ? Array.from({ length: channels }, () => new Type(width * height)) : null
  const scratch = Array.from({ length: channels }, () => new Float64Array(rows.length))
  const side = Math.min(320, Math.max(32, Math.floor(Math.sqrt(1048576 / rows.length))))
  const clipped = [0, 0]
  let count = 0
  for (let y = 0; y < height; y += side)
    for (let x = 0; x < width; x += side) {
      const box = { x, y, w: Math.min(side, width - x), h: Math.min(side, height - y) }
      const stack = rows.map((ls) => renderTile(doc, box, ls, null, true, process))
      for (let j = 0, q = 0; j < box.h; j++)
        for (let k = 0; k < box.w; k++, q++) {
          const at = (j + y) * width + x + k,
            src = 4 * q,
            dst = 4 * at
          let n = 0,
            coverage = 0
          for (const rgba of stack) {
            const a = rgba[src + 3]
            if (!(a > 0) || (renderer && a < 0.5)) continue
            coverage += a * (1 - coverage)
            for (let c = 0; c < samples; c++) {
              const value = c === 3 ? rgba.black[q] : rgba[src + c]
              check(Number.isFinite(value), '照片含非有限的通道值，无法统计')
              scratch[c][n] = renderer
                ? stackSample(value, depth, renderer.raw)
                : depth === 32
                  ? value
                  : Math.round(value * max) / max
            }
            n++
          }
          if (!n && !renderer) continue
          if (n) count++
          out.data[dst + 3] = renderer ? max : depth === 32 ? coverage : Math.round(coverage * max)
          const nativeValues = renderer?.compute(scratch, n, clipped)
          for (let c = 0; c < channels; c++) {
            let v = renderer ? nativeValues[c] : o.gain * statistic(scratch[c], n, o) + o.offset
            if (!renderer && depth !== 32) {
              if (v < 0) clipped[0]++
              if (v > 1) clipped[1]++
              v = Math.min(1, Math.max(0, v))
              v = Math.round((encodeResult ? toSRGB(v) : v) * max)
            } else check(Number.isFinite(Math.fround(v)), '统计结果超出浮点范围，请调低增益')
            if (process) planes[c][at] = v
            else out.data[dst + c] = v
          }
          if (channels === 1) out.data[dst + 1] = out.data[dst + 2] = out.data[dst]
        }
    }
  check(count > 0 || renderer, '源图像没有可用于统计的像素')
  const canvas = process ? processImage(doc, out, planes) : attachData(pixelsToCanvas(out), out)
  return {
    canvas,
    observations: rows.length,
    count,
    clipped,
    ...(renderer?.warning && { warning: renderer.warning }),
  }
}
