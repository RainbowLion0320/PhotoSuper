// Photo brackets are expressed in stops of received light. The sign is
// deliberately opposite to photographic EV100. Only differences matter.
import { check, number } from './surface.js'
import { linearSolution } from './align-fit.js'

export const responseNames = {
  auto: '自动估计',
  srgb: 'sRGB',
  gamma: '伽马',
  linear: '线性',
  curve: '自定义曲线',
}

function fraction(v) {
  if (typeof v !== 'string') return +v
  const [a, b = 1] = v.trim().split('/')
  return Number(a) / Number(b)
}
export function cameraExposure(camera = {}) {
  const t = fraction(camera.ExposureTime ?? camera.shutter)
  const f = fraction(camera.FNumber ?? camera.aperture ?? 1)
  const iso = fraction(camera.ISOSpeedRatings ?? camera.iso ?? 100)
  if (!(t > 0 && f > 0 && iso > 0)) return
  const ev = Math.log2((t * (iso / 100)) / (f * f))
  if (Number.isFinite(ev) && Math.abs(ev) <= 64) return ev
}
export const srgbLinear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const stops = (x) => Math.log2(Math.max(1e-10, x))
function median(list) {
  list.sort((a, b) => a - b)
  const mid = list.length >> 1
  return list.length & 1 ? list[mid] : (list[mid - 1] + list[mid]) / 2
}
export function validateResponse(curves) {
  check(Array.isArray(curves) && curves.length === 3, '响应曲线需要 R、G、B 三个通道')
  return curves.map((channel) => {
    check(Array.isArray(channel) && channel.length === 256, '每个通道需要 256 个线性曝光值')
    let last = 0
    const copy = channel.map((v) => {
      check(Number.isFinite(v) && v >= last && v <= 65536, '响应曲线应使用递增的非负有限值')
      return (last = v)
    })
    check(last > copy[0] && copy[128] > 0, '响应曲线缺少有效动态范围')
    return copy
  })
}
function priorCurve(settings) {
  const response = settings.response ?? 'auto'
  check(Object.hasOwn(responseNames, response), '响应曲线类型无效')
  if (response === 'curve') return validateResponse(settings.curves)
  const exponent = number(settings.power ?? 2.2, 0.1, 10)
  const fn = response === 'linear' ? (x) => x : response === 'gamma' ? (x) => x ** exponent : srgbLinear
  return Array.from({ length: 3 }, () => Array.from({ length: 256 }, (_, i) => fn(i / 255)))
}
export function interpolate(curve, x) {
  const r = x * 255,
    k = Math.min(254, Math.max(0, Math.floor(r)))
  return curve[k] + (curve[k + 1] - curve[k]) * (r - k)
}
// Make a small deterministic spatial sample of the *aligned* overlap.
// Each row packs normalized RGB or -1 when no observation exists.
function sampleGrid(frames, width, height) {
  const n = Math.min(width * height, Math.max(1000, Math.floor(48000 / frames.length)), 8192)
  const grid = frames.map(() => new Float32Array(n * 3).fill(-1))
  const step = (width * height) / n
  for (let i = 0; i < n; i++) {
    const p = Math.floor((i + ((i * 0.61803398875 + 0.5) % 1)) * step),
      x = p % width,
      y = Math.floor(p / width)
    for (let j = 0; j < frames.length; j++) {
      const f = frames[j],
        k = f.at(x, y)
      if (k < 0 || f.data[k + 3] < 0.95 * f.scale) continue
      for (let c = 0; c < 3; c++) grid[j][3 * i + c] = f.code(f.data[k + c])
    }
  }
  return grid
}
function exposurePair(a, b) {
  const diffs = []
  for (let i = 0; i < a.length; i++) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) diffs.push(a[i] - b[i])
  }
  if (!diffs.length) return
  const delta = median(diffs)
  for (let i = 0; i < diffs.length; i++) diffs[i] = Math.abs(diffs[i] - delta)
  const scatter = median(diffs)
  if (scatter > 1.2) return
  return {
    delta,
    weight:
      (Math.sqrt(diffs.length) * Math.min(1, diffs.length / 24) ** 2) /
      (0.06 + scatter) ** 2 /
      (1 + (delta / 2.7) ** 4),
    scatter,
    samples: diffs.length,
  }
}
// Consumer cameras may store a fixed pedestal. Estimate it only from a
// repeatable concentration in *two* differently exposed, dark frames.
function pedestal(grid, c) {
  if (grid.length < 3) return 0
  const modes = grid
    .map((row) => {
      const hist = new Uint32Array(32)
      let best = 0,
        n = 0
      for (let i = c; i < row.length; i += 3) {
        if (row[i] < 0) continue
        const k = Math.round(row[i] * 255)
        if (k < 32 && ++hist[k] > hist[best]) best = k
        n++
      }
      return { best, weight: hist[best] / Math.max(n, 1), spread: hist[best + 1] + hist[best - 1] }
    })
    .filter((x) => x.best >= 4 && x.weight > 0.12 && x.spread >= 5)
    .sort((a, b) => b.weight - a.weight)
  if (!modes.length) return 0
  const valid = modes.filter((x) => Math.abs(x.best - modes[0].best) < 3)
  return valid.length > 1 ? (median(valid.map((v) => v.best)) + 3) / 255 : 0
}
function bracket(frames, grid, prior, settings, black) {
  const manual = frames.map((f) => (f.ev == null ? undefined : number(f.ev, -64, 64)))
  const source = manual.map((v) => (v == null ? 'estimated' : 'manual'))
  const observations = frames.map((f) => cameraExposure(f.camera))
  // A manual bracket and EXIF are two independent coordinate systems. Use
  // their common images to register the origins before joining either.
  const offset = observations.flatMap((v, i) => (v != null && manual[i] != null ? [manual[i] - v] : []))
  const meta = observations.filter((v) => v != null)
  const varied = meta.length > 1 && Math.max(...meta) - Math.min(...meta) > 0.04
  const useExif = settings.exif !== false && varied && (!manual.some((v) => v != null) || offset.length)
  const shift = offset.length ? median(offset) : 0
  const ev = manual.map((v, i) => {
    if (v != null) return v
    if (useExif && observations[i] != null) {
      source[i] = 'exif'
      return observations[i] + shift
    }
  })
  const fixed = ev.filter((v) => v != null).length
  const comparisons = []
  if (fixed !== ev.length) {
    const a = grid.map((pixels, j) =>
      pixels.map((v, i) => {
        if (frames[j].linear) return v > 1e-6 && (!frames[j].bounded || v < 0.95) ? stops(v) : NaN
        if (v < (black[i % 3] ? black[i % 3] + 0.055 : 0.042) || v > 0.935) return NaN
        return stops(interpolate(prior[i % 3], v))
      }),
    )
    const n = ev.length,
      w = n + 1,
      m = new Float64Array(n * w)
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const pair = exposurePair(a[i], a[j])
        if (!pair) continue
        comparisons.push({ i, j, ...pair })
        const { weight: t, delta } = pair
        m[i * w + i] += t
        m[j * w + j] += t
        m[i * w + j] -= t
        m[j * w + i] -= t
        m[i * w + n] += t * delta
        m[j * w + n] -= t * delta
      }
    for (let i = 0; i < n; i++)
      if (ev[i] != null || (!fixed && i === 0)) {
        m.fill(0, i * w, (i + 1) * w)
        m[i * w + i] = 1
        m[i * w + n] = ev[i] ?? 0
      }
    const result = linearSolution(m, n)
    check(
      result?.every((v) => Number.isFinite(v) && Math.abs(v) < 128),
      '部分照片没有共同的中间调，无法估计曝光。请补充每张的曝光档差',
    )
    for (let i = 0; i < n; i++) if (ev[i] == null) ev[i] = result[i]
  }
  const center = median(ev.slice())
  const span = Math.max(...ev) - Math.min(...ev)
  check(span >= 0.025, '没有可辨别的曝光差。请指定曝光档差，等曝光照片可使用统计堆栈')
  check(span <= 64, '曝光跨度大于 64 档，请检查曝光参数')
  const quality = grid.map((p, i) => {
    let good = 0
    for (const v of p) if (v > 0.08 && v < 0.94) good += Math.min(1, v * 5, (1 - v) * 5)
    return good / p.length - (0.05 * Math.abs(ev[i] - center)) / span
  })
  const index =
    settings.reference == null
      ? quality.indexOf(Math.max(...quality))
      : number(settings.reference, 1, frames.length, true) - 1
  const base = settings.base == null ? center : number(settings.base, -64, 64)
  check(
    ev.every((v) => Math.abs(v - base) <= 64),
    '参考亮度与输入曝光相差过大',
  )
  return { source, ev, base, span, reference: index + 1, pairs: comparisons.length, fixed }
}
// Solve log f(z) - log E(x) = log t for a smooth response curve.
// Eliminate each unknown log irradiance analytically with a weighted
// mean, so a bracket of any length still needs just 256 unknowns.
function fit(grid, ev, c, prior, black) {
  const n = 256,
    w = n + 1,
    a = new Float64Array(n * w)
  const values = new Uint8Array(grid.length),
    weights = new Float64Array(grid.length)
  const times = new Float64Array(grid.length),
    seen = new Uint8Array(n)
  let count = 0
  for (let i = c; i < grid[0].length; i += 3) {
    let used = 0,
      sum = 0,
      avg = 0,
      min = Infinity,
      max = -Infinity
    for (let j = 0; j < grid.length; j++) {
      const v = Math.round(255 * grid[j][i])
      if (v < Math.max(3, 255 * black + 1) || v > 252) continue
      const weight = (Math.min(v, 255 - v) / 128) ** 2
      values[used] = v
      times[used] = ev[j]
      weights[used++] = weight
      avg += ev[j] * weight
      sum += weight
      min = Math.min(min, ev[j])
      max = Math.max(max, ev[j])
    }
    if (used < 2 || max - min < 0.1) continue
    count++
    for (let j = 0; j < used; j++) {
      const v = values[j],
        p = v * w,
        t = weights[j]
      seen[v] = 1
      a[p + v] += t
      a[p + n] += t * (times[j] - avg / sum)
      for (let k = 0; k < used; k++) a[p + values[k]] -= (t * weights[k]) / sum
    }
  }
  if (count < 40 || seen.reduce((x, y) => x + y, 0) < 40) return
  const smooth = Math.max(120, count * 1.6)
  const d = [1, -2, 1]
  for (let i = 1; i < 255; i++) {
    const scale = smooth * (0.025 + (Math.min(i, 255 - i) / 128) ** 2)
    for (let u = 0; u < 3; u++)
      for (let v = 0; v < 3; v++) a[(i + u - 1) * w + i + v - 1] += d[u] * d[v] * scale
  }
  for (let i = 0; i < n; i++) {
    const weight = i === 128 ? 1e5 : 0.0001
    a[i * w + i] += weight
    a[i * w + n] += weight * stops(prior[Math.max(i, 1)])
  }
  const logs = linearSolution(a, n)
  if (!logs?.every(Number.isFinite)) return
  const curve = logs.map((v) => 2 ** v)
  if (curve[235] < 0.35 || curve[235] > 8 || curve[10] > 0.1 || curve[255] > 64) return
  // Pool adjacent violators. A decreasing segment produces reversed
  // gradients precisely at a transition from one exposure to another.
  const groups = []
  for (let i = 1; i < n; i++) {
    let sum = curve[i],
      k = 1
    while (groups.length && groups.at(-1).mean > sum / k) {
      const last = groups.pop()
      sum += last.mean * last.count
      k += last.count
    }
    groups.push({ mean: sum / k, count: k })
  }
  curve[0] = 0
  let p = 1
  for (const block of groups) for (let i = 0; i < block.count; i++) curve[p++] = block.mean
  return curve
}
export function calibrate(frames, width, height, settings = {}) {
  const grid = sampleGrid(frames, width, height)
  const prior = priorCurve(settings)
  const black = [0, 1, 2].map((c) => pedestal(grid, c))
  const br = bracket(frames, grid, prior, settings, black)
  const auto = !settings.response || settings.response === 'auto'
  const fitCurve = auto && (br.fixed >= 2 || br.span > 2) && !frames.some((f) => f.linear)
  const fitted = fitCurve ? prior.map((p, c) => fit(grid, br.ev, c, p, black[c])) : []
  const success = fitted.length === 3 && fitted.every(Boolean)
  const response = frames.every((f) => f.linear)
    ? 'linear'
    : success
      ? 'estimated'
      : auto
        ? 'srgb'
        : settings.response
  const curves = response === 'linear' ? priorCurve({ response: 'linear' }) : success ? fitted : prior
  return { ...br, response, curves, black, linearInputs: frames.flatMap((f, i) => (f.linear ? [i + 1] : [])) }
}
