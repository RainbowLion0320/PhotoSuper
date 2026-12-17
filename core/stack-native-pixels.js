// Calibrated on the independent Photoshop fixtures in tests/photoshop-stack.jsx.
// A native renderer applies a coverage cutoff. The extra PhotoSuper modes
// and old layered recipes keep their original, continuous alpha semantics.
import { toSRGB } from './colors.js'
import { sceneLab, inkRenderer } from './stack-native-ink.js'
import { check } from './surface.js'
import { profileOf, renderProfile } from './color-profile.js'
import { colorTransform } from './color-engine.js'

const componentStatistics = new Set(['minimum', 'maximum', 'range', 'median', 'mean'])
const f = Math.fround

export function stackSample(value, depth, raw) {
  if (depth === 32) return f(value)
  if (depth === 16) return Math.round(value * 32768) / 32768
  const byte = Math.round(255 * value)
  return raw ? byte / 255 : f(byte * f(1 / 255))
}

// The floating renderer accumulates at channel precision. With constant
// input, a difference of a single ULP in the mean can change skewness near
// a zero denominator. Avoid introducing a second rounding in double precision.
function moment(a, n, mode) {
  let sum = 0
  for (let j = 0; j < n; j++) sum = f(sum + a[j])
  if (mode === 'summation') return sum
  const center = f(sum / n)
  if (mode === 'mean') return center
  if (n < 2) return 0
  let square = 0,
    power = 0
  for (let j = 0; j < n; j++) {
    const x = f(a[j] - center),
      xx = f(x * x)
    square = f(square + xx)
    if (mode === 'skewness') power = f(power + f(xx * x))
    if (mode === 'kurtosis') power = f(power + f(xx * xx))
  }
  const variance = f(square / (n - 1))
  if (mode === 'variance') return variance
  const deviation = f(Math.sqrt(variance))
  if (mode === 'standardDeviation') return deviation
  const divisor = mode === 'skewness' ? f(variance * deviation) : f(variance * variance)
  // The zero-contrast guard is on variance for skew and on the
  // square of variance for kurtosis (signed 32-bit step controls).
  return (mode === 'skewness' ? variance : divisor) > 1e-16 ? f(f(power / (n - 1)) / divisor) : 0
}

export function stackRenderer(doc, mode, statistic) {
  const { depth } = doc,
    lab = doc.mode === 'Lab',
    cmyk = doc.mode === 'CMYK'
  const raw = componentStatistics.has(mode)
  const count = doc.mode === 'Grayscale' ? 1 : raw && cmyk ? 4 : 3
  const ink = cmyk && !raw ? inkRenderer(doc) : null
  const profile = renderProfile(doc)
  const transform =
    !raw &&
    depth !== 32 &&
    doc.mode === 'RGB' &&
    profile?.canOutput &&
    !/^sRGB(?:$| IEC61966-2\.1$)/i.test(profile.name)
      ? colorTransform(profileOf('linear-srgb'), profile, { bytes: 2, intent: 'relative' })
      : null
  const colors = new Float64Array(4),
    work = new Float64Array(4)
  const max = depth === 16 ? 32768 : depth === 8 ? 255 : 1
  const options = { mode }
  const fromWord = (v) => Math.min(65535, Math.max(0, Math.round(v * 65535)))
  function compute(samples, n, clipped) {
    for (let c = 0; c < count; c++) {
      const a = samples[c]
      let value
      if (!n) {
        // Photoshop can emit NaN / FLT_MAX / -2e20 in empty HDR regions.
        // Keep the original pixels on pass-through; recomputed HDR caches
        // use finite black there so filters and transforms can still run.
        value = depth === 32 ? 0 : mode === 'minimum' ? 1 : mode === 'range' ? 1 / max : 0
      } else if ((raw && mode !== 'mean') || mode === 'entropy') {
        value = statistic(a, n, options)
        if (mode === 'maximum') value = Math.max(0, value)
      } else value = moment(a, n, mode)
      check(Number.isFinite(value), '原生堆栈统计结果超出浮点范围，请使用分层结果并调低增益')
      // Eight-bit Lab means pass through normalized float samples before
      // being written back to the signed a/b axes, centered at 128.
      colors[c] = lab && depth === 8 && mode === 'mean' && c ? (value * 256) / 255 : value
    }
    // Floating statistics are interpreted as linear color. In CMYK and
    // Lab the renderer uses the first three stored sample planes as RGB,
    // then converts the result back to the document's device components.
    if (!raw && depth !== 32) {
      if (lab) {
        sceneLab(colors[0], colors[1], colors[2], work)
        colors[0] = work[0] / 100
        colors[1] = (128 + work[1]) / (depth === 8 ? 255 : 256)
        colors[2] = (128 + work[2]) / (depth === 8 ? 255 : 256)
      } else if (cmyk) {
        ink(colors[0], colors[1], colors[2], colors)
      } else if (transform) {
        transform.pixel(fromWord(colors[0]), fromWord(colors[1]), fromWord(colors[2]), 0, work)
        for (let i = 0; i < 3; i++) colors[i] = work[i] / 65535
      } else for (let i = 0; i < count; i++) colors[i] = toSRGB(colors[i])
    }
    if (depth !== 32)
      for (let i = 0; i < (cmyk ? 4 : count); i++) {
        if (colors[i] < 0) clipped[0]++
        if (colors[i] > 1) clipped[1]++
        const v = Math.max(0, Math.min(max, Math.floor(colors[i] * max + 0.50000001)))
        colors[i] = depth === 8 ? v : v * 2 - (v > 16384 ? 1 : 0)
      }
    return colors
  }
  const warning =
    cmyk && !raw && !profile?.canOutput
      ? '嵌入文档缺少可用于输出的 CMYK 配置。当前按通用分色预览，可在源文档中指定印刷 ICC 以匹配原工作空间。'
      : undefined
  return { count, raw, compute, warning }
}
