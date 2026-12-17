// Map floating-point scene values to the display at a virtual exposure.
// Keeps the master and the document's composite cache entirely untouched.
import { sourceProfile } from './color-view.js'
import { profileOf } from './color-profile.js'
import { colorTransform } from './color-engine.js'
import { number, surface, check } from './surface.js'
import { clamp01 } from './blend.js'

export function lightPreview(
  doc,
  pixels,
  { exposure = 0, gamma = 1, clipping = false, mode = 'color', proof } = {},
) {
  const { width, height, data } = pixels
  check(data instanceof Float32Array && width * height * 4 === data.length, '需要浮点 RGB 样本')
  const from = sourceProfile(doc)
  const transform = colorTransform(from, profileOf('srgb'), {
    bytes: 4,
    alpha: true,
    linearIn: true,
    proof: proof?.enabled ? proof.profile : undefined,
    intent: proof?.intent,
    black: proof?.black,
    paper: proof?.paper,
  })
  const gain = 2 ** number(exposure, -32, 32),
    power = 1 / number(gamma, 0.1, 10)
  const ctx = surface(width, height).getContext('2d')
  const rows = Math.max(1, Math.floor(262144 / width))
  const gray = from.channels === 1
  const buffer = new Float32Array(width * Math.min(height, rows) * (gray ? 2 : 4))
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(height - y, rows),
      n = h * width,
      first = y * width * 4
    const im = ctx.createImageData(width, h),
      out = im.data
    for (let i = 0, p = first, q = 0; i < n; i++, p += 4) {
      for (let c = 0; c < (gray ? 1 : 3); c++) {
        const light = data[p + c] * gain
        buffer[q++] = power === 1 ? light : Math.max(light, 0) ** power
      }
      buffer[q++] = data[p + 3]
    }
    const values = transform.apply(buffer.subarray(0, n * (gray ? 2 : 4)))
    for (let i = 0, p = first, q = 0; i < n; i++, p += 4, q += 4) {
      const a = data[p] * gain,
        b = data[p + 1] * gain,
        c = data[p + 2] * gain
      if (mode === 'stops') {
        const u = clamp01((Math.log2(Math.max(1e-12, a * 0.2126 + b * 0.7152 + c * 0.0722) / 0.18) + 8) / 16)
        out[q] = 255 * clamp01(2.3 * u - 0.38)
        out[q + 1] = 255 * clamp01(1.12 - 2 * Math.abs(u - 0.57))
        out[q + 2] = 255 * clamp01(1.7 - 2.7 * u)
      } else if (clipping && Math.max(a, b, c) > 1) {
        out[q] = 255
        out[q + 1] = 46
        out[q + 2] = 67
      } else if (clipping && Math.min(a, b, c) < 0) {
        out[q] = 38
        out[q + 1] = 122
        out[q + 2] = 255
      } else {
        out[q] = values[q] * 255
        out[q + 1] = values[q + 1] * 255
        out[q + 2] = values[q + 2] * 255
      }
      out[q + 3] = data[p + 3] * 255
    }
    ctx.putImageData(im, 0, y)
  }
  return ctx.canvas
}
