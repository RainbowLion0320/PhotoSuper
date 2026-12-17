import { check } from './surface.js'
import { pixelsToCanvas } from './field-pixels.js'
import { clamp01 } from './blend.js'
import { channelValue } from './exr-planes.js'
import { multiplyRGB, sceneMatrix, toXYZ } from './scene-color.js'

// Collect channel sets by their entire dotted prefix, including the view
// qualifier. A data channel such as "normal.x" is not a color component.
export function exrGroups(list) {
  const names = new Map(list.map((c) => [c.name, c]))
  const used = new Set(),
    colors = []
  for (const c of list) {
    const prefix = c.name.slice(0, c.name.lastIndexOf('.') + 1)
    if (used.has(prefix)) continue
    const [r, g, b, a, y, ry, by] = ['R', 'G', 'B', 'A', 'Y', 'RY', 'BY'].map((n) => names.get(prefix + n))
    const rgb = r && g && b ? [r, g, b] : null
    if (!rgb && !y) continue
    used.add(prefix)
    const yca = !rgb && ry && by
    const channels = rgb || (yca ? [y, ry, by] : [y])
    for (const x of [...channels, a]) if (x) names.delete(x.name)
    colors.push({ prefix: prefix.slice(0, -1), kind: rgb ? 'rgb' : yca ? 'yca' : 'y', channels, a })
  }
  colors.sort((a, b) => Number(!!a.prefix) - Number(!!b.prefix))
  const other = [...names.values()].map((c) => ({ kind: 'aux', prefix: c.name, channels: [c] }))
  return [...colors, ...other]
}
// Symmetric reconstruction kernel from ImfRgbaYca.cpp (OpenEXR, BSD-3).
const taps = [0.627123, -0.186077, 0.087929, -0.043159, 0.019597, -0.00754, 0.002128]
function expand(values, width, height, step, horizontal, chroma) {
  if (step === 1) return values
  const stride = horizontal ? 1 : width
  const n = horizontal ? width : height,
    total = horizontal ? height : width
  const src = horizontal ? width : 1,
    dst = horizontal ? width * step : 1
  const out = new Float32Array(values.length * step)
  for (let i = 0; i < total; i++) {
    const r = i * src,
      w = i * dst
    for (let j = 0; j < n; j++) {
      const left = values[r + j * stride],
        right = values[r + Math.min(n - 1, j + 1) * stride]
      out[w + j * step * stride] = left
      if (chroma && step === 2) {
        let v = 0
        for (let k = 0; k < taps.length; k++)
          v +=
            taps[k] *
            (values[r + Math.max(0, j - k) * stride] + values[r + Math.min(n - 1, j + 1 + k) * stride])
        out[w + (j * 2 + 1) * stride] = v
      } else
        for (let k = 1; k < step; k++) out[w + (j * step + k) * stride] = left + ((right - left) * k) / step
    }
  }
  return out
}
function unpack(c, issues, chroma = false) {
  const { width, height, xs, ys } = c
  const v = new Float32Array(width * height)
  for (let i = 0; i < v.length; i++) {
    const value = channelValue(c, i)
    if (!Number.isFinite(value)) issues.invalid++
    else {
      v[i] = value
      if (c.type === 0 && value !== v[i]) issues.integer++
    }
  }
  return expand(expand(v, width, height, xs, true, chroma), width * xs, height, ys, false, chroma)
}
export function exrPixels(part, level, group, opts, issues) {
  const { width, height } = level
  const { channels, kind, a } = group
  const [r, g, b] = channels.map((c, i) => unpack(c, issues, kind === 'yca' && i > 0))
  const alpha = a ? unpack(a, issues) : null
  const convert =
    opts.space !== 'numbers' && ['rgb', 'yca'].includes(kind) ? sceneMatrix(part.primaries) : null
  const [wr, wg, wb] = kind === 'yca' ? toXYZ(part.primaries).slice(3, 6) : [0, 1, 0]
  const data = new Float32Array(width * height * 4),
    rgb = []
  const associate = opts.alpha !== 'straight'
  for (let i = 0, p = 0; i < r.length; i++, p += 4) {
    let red = r[i],
      green = red,
      blue = red
    if (kind === 'rgb') {
      green = g[i]
      blue = b[i]
    }
    if (kind === 'yca') {
      const y = red
      red = y * (1 + g[i])
      blue = y * (1 + b[i])
      green = (y - wr * red - wb * blue) / wg
    }
    if (convert) {
      multiplyRGB(convert, red, green, blue, rgb)
      red = rgb[0]
      green = rgb[1]
      blue = rgb[2]
    }
    const coverage = alpha ? alpha[i] : 1
    if (coverage < 0 || coverage > 1) issues.alpha++
    // Keep radiance from zero-alpha emissive effects in the native pixel
    // buffers even though a normal PSD composite cannot show this emission.
    if (!coverage && (red || green || blue)) issues.emissive++
    const k = associate && coverage > 0 ? 1 / coverage : 1
    data[p] = red * k
    data[p + 1] = green * k
    data[p + 2] = blue * k
    data[p + 3] = opts.alpha === 'channel' ? 1 : clamp01(coverage)
    check(
      Number.isFinite(data[p]) && Number.isFinite(data[p + 1]) && Number.isFinite(data[p + 2]),
      'EXR 直通颜色超出 32 位浮点范围',
    )
  }
  return { canvas: pixelsToCanvas({ width, height, data }), alpha: opts.alpha === 'channel' ? alpha : null }
}
