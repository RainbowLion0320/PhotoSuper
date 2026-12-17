import encoder from 'gifenc'
import gif from 'omggif'
import { check, dimensions, surface } from './surface.js'
const { GIFEncoder, applyPalette, quantize } = encoder

export function gifFrames(bytes) {
  const reader = new gif.GifReader(bytes)
  const { width: w, height: h } = reader
  dimensions(w, h)
  const count = reader.numFrames()
  check(count && count <= 560 && count * w * h <= 100000000, 'GIF 帧数或解码总像素超出容量')
  const pixels = new Uint8ClampedArray(w * h * 4)
  const frames = []
  for (let i = 0; i < count; i++) {
    const info = reader.frameInfo(i)
    const { x, y, width, height, disposal } = info
    check(width > 0 && height > 0 && x + width <= w && y + height <= h, 'GIF 局部帧尺寸无效')
    const restored = disposal === 3 ? pixels.slice() : null
    reader.decodeAndBlitFrameRGBA(i, pixels)
    const canvas = surface(w, h),
      ctx = canvas.getContext('2d'),
      data = ctx.createImageData(w, h)
    data.data.set(pixels)
    ctx.putImageData(data, 0, 0)
    frames.push({
      canvas,
      delay: (info.delay || 0) / 100,
      dispose: disposal === 2 ? 'dispose' : disposal === 1 ? 'none' : 'auto',
    })
    if (disposal === 2) {
      for (let row = y; row < y + height; row++) pixels.fill(0, (row * w + x) * 4, (row * w + x + width) * 4)
    } else if (restored) pixels.set(restored)
  }
  const loops = reader.loopCount()
  return { frames, repeats: loops === 0 ? 0 : Math.min((loops || 0) + 1, 65535) }
}
export function makeGif(repeats, colors = 256) {
  const writer = GIFEncoder()
  check(Number.isInteger(colors) && colors >= 2 && colors <= 256, 'GIF 调色板应为 2 至 256 色')
  return {
    push(canvas, frame) {
      const { width: w, height: h } = canvas
      check(w <= 65535 && h <= 65535, 'GIF 尺寸越界')
      const data = canvas.getContext('2d').getImageData(0, 0, w, h).data
      let transparent = false
      for (let i = 3; i < data.length; i += 4)
        if (data[i] < 128) {
          transparent = true
          break
        }
      // Reserve alpha explicitly so a sparse transparent pixel cannot be
      // merged into an opaque palette entry by color quantization.
      const palette = quantize(data, colors - Number(transparent), { format: 'rgb565' })
      const index = applyPalette(data, palette, 'rgb565')
      const transparentIndex = transparent ? palette.length : 0
      if (transparent) {
        palette.push([0, 0, 0])
        for (let i = 0; i < index.length; i++) if (data[4 * i + 3] < 128) index[i] = transparentIndex
      }
      if (palette.length < 2) palette.push([0, 0, 0])
      writer.writeFrame(index, w, h, {
        palette,
        transparent,
        transparentIndex,
        delay: Math.round(frame.delay * 1000),
        repeat: repeats === 0 ? 0 : repeats === 1 ? -1 : repeats - 1,
        dispose: frame.dispose === 'none' ? 1 : 2,
      })
      check(writer.bytesView().length <= 512 * 1024 * 1024, 'GIF 超过 512 MiB')
    },
    finish() {
      writer.finish()
      return writer.bytes()
    },
  }
}
