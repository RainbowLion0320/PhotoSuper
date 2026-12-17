// Synthetic primary ramps, mixed samples, signed constants and HDR pixels.
import '../cli/engine.js'
import { createDocument as create, applyOperation as edit, surface } from '../core/document.js'
import { attachData, colorView } from '../core/precision.js'
import { photoshopWord } from '../core/precision-word.js'
import { processImage } from '../core/component-edit.js'
export function rampDocument(mode, depth, width = 257, height = 32) {
  const d = create(width, height, '#ffffff', { depth, mode })
  const c = mode === 'CMYK' ? 4 : 3,
    Type = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8ClampedArray,
    max = depth === 32 ? 1 : depth === 16 ? 65535 : 255
  const planes = Array.from({ length: c }, () => new Type(width * height))
  const data = new Type(4 * width * height)
  for (let i = 0; i < width * height; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    for (let k = 0; k < c; k++) {
      const val =
        y < 4
          ? y === k
            ? x / (width - 1)
            : 0
          : y === 4
            ? x / (width - 1)
            : ((i * 1073 + k * 9531 + k * x * 67 + y * 1973) % (max + 1)) / max
      let z =
        depth === 32
          ? y <= 4
            ? val
            : ((i * 1471 + k * 3253 + y * 69) % 7641) / 4096 - 0.21
          : Math.round(max * (mode === 'CMYK' ? 1 - val : val))
      if (depth === 16) z = photoshopWord(z)
      planes[k][i] = z
      if (k < 3) data[i * 4 + k] = z
    }
    data[i * 4 + 3] = max
  }
  let pixels = { width, height, data }
  if (depth === 8) {
    pixels = d.layers[0].canvas.getContext('2d').createImageData(width, height)
    pixels.data.set(data)
  }
  d.layers[0].canvas = ['CMYK', 'Lab'].includes(mode)
    ? processImage(d, pixels, planes)
    : depth === 32
      ? attachData(surface(width, height), pixels)
      : depth === 8
        ? colorView(pixels)
        : attachData(colorView(pixels), pixels)
  edit(d, { op: 'set', id: 1, name: 'Ramp' })
  return d
}
