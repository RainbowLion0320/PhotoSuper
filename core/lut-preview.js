import { surface, check } from './surface.js'
import { hslToRgb, labToRgb, rgbToLab } from './colors.js'
import { mapLookup } from './lut-write.js'

export function lookupChannels(t) {
  return t.mode === 'CMYK' ? 4 : t.mode === 'Grayscale' ? 1 : 3
}
export function lookupSamples(t, points) {
  const channels = lookupChannels(t)
  for (const p of points)
    check(p.length === channels && p.every(Number.isFinite), '查找表需要 ' + channels + ' 个通道值')
  const result = mapLookup(t, Float32Array.from(points.flat()), channels)
  check(result.every(Number.isFinite), '采样结果超出范围')
  return points.map((input, i) => ({
    input,
    output: Array.from(result.subarray(i * channels, (i + 1) * channels)),
  }))
}
function fromRGB(mode, r, g, b) {
  if (mode === 'Lab') {
    const [l, a, c] = rgbToLab(r, g, b)
    return [l, ((a + 1) * 128) / 255, ((c + 1) * 128) / 255]
  }
  if (mode === 'CMYK') {
    const v = Math.max(r, g, b) || 1e-8
    return [1 - r / v, 1 - g / v, 1 - b / v, 1 - v]
  }
  if (mode === 'Grayscale') return [r * 0.299 + g * 0.587 + b * 0.114]
  return [r, g, b]
}
function toRGB(mode, x, y, z, k) {
  if (mode === 'Lab') return labToRgb(x, (y * 255) / 128 - 1, (z * 255) / 128 - 1)
  if (mode === 'CMYK') return [(1 - x) * (1 - k), (1 - y) * (1 - k), (1 - z) * (1 - k)]
  if (mode === 'Grayscale') return [x, x, x]
  return [x, y, z]
}
// Repeat the same lightness and hue wedges for each source/result pair.
export function lookupChart(t, width = 512, height = 168) {
  const c = surface(width, height),
    ctx = c.getContext('2d'),
    image = ctx.createImageData(width, height)
  const half = height >> 1,
    channels = lookupChannels(t),
    center = width * half
  const samples = new Float32Array(center * channels)
  const rgb = []
  for (let y = 0, p = 0; y < half; y++)
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1),
        v = y / half
      if (v < 0.25) rgb[0] = rgb[1] = rgb[2] = u
      else hslToRgb(rgb, u, 0.82, 0.16 + (Math.floor((v - 0.25) * 8) / 5) * 0.68)
      samples.set(fromRGB(t.mode, ...rgb), p)
      p += channels
    }
  const adjusted = mapLookup(t, samples.slice(), channels)
  for (const [index, data] of [samples, adjusted].entries()) {
    for (let i = 0, j = index * center * 4; i < data.length; i += channels, j += 4) {
      const color = toRGB(t.mode, data[i], data[i + 1], data[i + 2], data[i + 3])
      for (let k = 0; k < 3; k++) image.data[j + k] = color[k] * 255
      image.data[j + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return c
}
