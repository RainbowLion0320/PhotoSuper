// Build a bounded request on its own buffer. A worker transfer must never
// detach ImageData belonging to a document, selection preview or undo step.
import { check } from './surface.js'

export function detectionPixels({ data, width: w, height: h }, kind, box) {
  const { x = 0, y = 0, width = w, height = h } = box || {}
  check(
    data.length === w * h * 4 &&
      width > 0 &&
      height > 0 &&
      x >= 0 &&
      y >= 0 &&
      x + width <= w &&
      y + height <= h,
    '识别图像范围有误',
  )
  const scale = Math.min(1, 2048 / Math.max(width, height))
  const dw = Math.max(1, Math.round(width * scale)),
    dh = Math.max(1, Math.round(height * scale))
  const pixels = new Uint8ClampedArray(dw * dh * 4)
  if (scale === 1) {
    for (let j = 0; j < height; j++) {
      const offset = ((y + j) * w + x) * 4
      pixels.set(data.subarray(offset, offset + width * 4), j * width * 4)
    }
  } else {
    // The subsequent low-resolution network performs its own filtered resize.
    // Average all covered source pixels first to avoid sparse sampling on PSBs.
    for (let v = 0; v < dh; v++) {
      const y0 = y + Math.floor((v * height) / dh),
        y1 = y + Math.floor(((v + 1) * height) / dh)
      for (let u = 0; u < dw; u++) {
        const x0 = x + Math.floor((u * width) / dw),
          x1 = x + Math.floor(((u + 1) * width) / dw)
        let r = 0,
          g = 0,
          b = 0,
          a = 0
        for (let j = y0; j < y1; j++)
          for (let i = (j * w + x0) * 4; i < (j * w + x1) * 4; i += 4) {
            const opacity = data[i + 3]
            r += data[i] * opacity
            g += data[i + 1] * opacity
            b += data[i + 2] * opacity
            a += opacity
          }
        const i = (v * dw + u) * 4
        if (a) {
          pixels[i] = r / a
          pixels[i + 1] = g / a
          pixels[i + 2] = b / a
          pixels[i + 3] = a / ((x1 - x0) * (y1 - y0))
        }
      }
    }
  }
  return { kind, width: dw, height: dh, pixels }
}
