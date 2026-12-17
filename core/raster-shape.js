// Pixel-mode primitives create a straight-alpha layer at its own bounds.
// Its color can be a sampled file tuple, including a native black plate.
// Never premultiply through an 8-bit canvas before writing a partial edge.
import { check } from './surface.js'
import { paintSwatch, canSamplePaint } from './paint-color.js'
import { devicePaint } from './paint-device.js'
import { ellipseMask } from './ellipse.js'
import { byteToPhotoshop } from './precision-word.js'
import { parseHex } from './colors.js'
import { pixelsToCanvas } from './field-pixels.js'

// Keep the byte source for legacy hex operations. The document writer
// applies Photoshop's 16-bit scaling and computes gray before decoding
// linear HDR. Raw and profile-managed samples bypass this conversion.
function byteShape(color, width, height, alpha) {
  const { r, g, b } = parseHex(color)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let j = 0, i = 0; i < data.length; j++, i += 4) {
    if (alpha && !alpha[j]) continue
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = alpha ? alpha[j] : 255
  }
  return pixelsToCanvas({ width, height, data })
}

export function rasterShape(doc, options, width, height) {
  const { color, op, antialias = true } = options
  check(typeof antialias === 'boolean', '消除锯齿应为布尔值')
  check(canSamplePaint(doc) || typeof color === 'string', '此模式请使用 #rrggbb 绘制')
  const bounds = { left: 0, top: 0, width, height }
  const ellipse = op === 'ellipse'
  // The marquee has no interior at a diameter of one. Preserve a visible
  // line for the one-pixel drawing tool instead of adding an empty layer.
  const alpha =
    ellipse && width > 1 && height > 1
      ? ellipseMask({ x: 0, y: 0, width, height }, undefined, antialias)
      : null
  if (typeof color === 'string') return byteShape(color, width, height, alpha)
  const [r, g, b, k] = paintSwatch(doc, color).base
  const target = devicePaint(doc, bounds, bounds, 'normal', false, 0)
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const a = alpha ? alpha[i] : 255
      if (a) target.write(x, y, r, g, b, doc.depth === 16 ? byteToPhotoshop[a] / 65535 : a / 255, k)
    }
  return target.finish()
}
