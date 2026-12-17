// Generate both sides of an assignment preview from the very same native
// plates. An RGB thumbnail cannot distinguish process black from rich black.
import { eachComponentTile } from './compositor.js'
import { processCodec } from './process-pixels.js'
import { check, surface } from './surface.js'
import { clamp01 } from './blend.js'

export function inkPreview(doc, width, height) {
  check(
    doc.mode === 'CMYK' &&
      width > 0 &&
      height > 0 &&
      width <= doc.width &&
      height <= doc.height &&
      Number.isInteger(width) &&
      Number.isInteger(height) &&
      width * height <= 1000000,
    '需要有效的印刷预览尺寸',
  )
  const ink = new Float32Array(width * height * 5)
  const count = new Uint32Array(width * height)
  const xs = Uint32Array.from({ length: doc.width }, (_, x) => Math.floor(((x + 0.5) * width) / doc.width))
  eachComponentTile(doc, (pixels, b) => {
    for (let y = 0; y < b.h; y++) {
      const row = Math.floor(((y + b.y + 0.5) * height) / doc.height) * width
      for (let x = 0; x < b.w; x++) {
        const j = y * b.w + x,
          i = j * 4,
          k = row + xs[x + b.x]
        const a = clamp01(pixels[i + 3])
        count[k]++
        if (!a) continue
        const p = 5 * k
        for (let c = 0; c < 3; c++) ink[p + c] += a * (1 - pixels[i + c])
        ink[p + 3] += a * (1 - pixels.black[j])
        ink[p + 4] += a
      }
    }
  })
  return (profile) => {
    const codec = processCodec({ mode: 'CMYK', depth: doc.depth, profile })
    const canvas = surface(width, height)
    const ctx = canvas.getContext('2d')
    const image = ctx.createImageData(width, height)
    const out = []
    for (let k = 0; k < count.length; k++) {
      const i = 4 * k,
        p = 5 * k,
        a = ink[p + 4]
      if (!a) continue
      codec.decode(ink[p] / a, ink[p + 1] / a, ink[p + 2] / a, ink[p + 3] / a, out)
      for (let c = 0; c < 3; c++) image.data[i + c] = Math.round(out[c])
      image.data[i + 3] = Math.round((255 * a) / count[k])
    }
    ctx.putImageData(image, 0, 0)
    return canvas
  }
}
