import { check, number } from './surface.js'
import { noise } from './blend.js'

const bayer8 = Uint8Array.of(
  0,
  48,
  12,
  60,
  3,
  51,
  15,
  63,
  32,
  16,
  44,
  28,
  35,
  19,
  47,
  31,
  8,
  56,
  4,
  52,
  11,
  59,
  7,
  55,
  40,
  24,
  36,
  20,
  43,
  27,
  39,
  23,
  2,
  50,
  14,
  62,
  1,
  49,
  13,
  61,
  34,
  18,
  46,
  30,
  33,
  17,
  45,
  29,
  10,
  58,
  6,
  54,
  9,
  57,
  5,
  53,
  42,
  26,
  38,
  22,
  41,
  25,
  37,
  21,
)
export const screenThreshold = (x, y) => (bayer8[(y & 7) * 8 + (x & 7)] + 0.5) / 64
export const screenShapes = ['round', 'diamond', 'ellipse', 'line', 'square', 'cross']

function halftone(o, resolution) {
  const shape = o.screenShape ?? 'round'
  check(screenShapes.includes(shape), '未知的网点形状')
  const frequency = number(o.frequency ?? Math.min(53, resolution / 5), 0.01, 10000)
  const angle = (number(o.screenAngle ?? 45, -360, 360) * Math.PI) / 180
  const co = (frequency * Math.cos(angle)) / resolution,
    si = (frequency * Math.sin(angle)) / resolution
  // A dot function's area is not generally proportional to the radius.
  // Integrate one cell so a 50% field also has about 50% black coverage.
  const score =
    shape === 'round'
      ? (x, y) => x * x + y * y
      : shape === 'diamond'
        ? (x, y) => x + y
        : shape === 'ellipse'
          ? (x, y) => x * x + 2 * y * y
          : shape === 'line'
            ? (x, y) => y
            : shape === 'cross'
              ? (x, y) => Math.min(x, y)
              : (x, y) => Math.max(x, y)
  const area = new Float32Array(4096)
  const code = (x, y) => Math.min(4095, Math.floor(score(x, y) * 1365))
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) area[code((x + 0.5) / 256, (y + 0.5) / 256)]++
  let a = 0
  for (let i = 0; i < area.length; i++) {
    const n = area[i]
    area[i] = (a + 0.5 * n) / 65536
    a += n
  }
  const axis = (t) => 2 * Math.abs(t - Math.floor(t) - 0.5)
  return (x, y) =>
    1 - area[code(axis((x + 0.5) * co + (y + 0.5) * si), axis((y + 0.5) * co - (x + 0.5) * si))]
}

// Serpentine Floyd–Steinberg in two rolling rows for gray or indexed color.
export function diffusion(width, components) {
  let row = new Float32Array((width + 2) * components),
    next = new Float32Array(row.length)
  return {
    start() {
      const temp = row
      row = next
      next = temp
      next.fill(0)
    },
    value(x, c) {
      return row[(x + 1) * components + c]
    },
    send(x, c, delta, step) {
      const i = (x + 1) * components + c,
        dx = step * components,
        f = delta / 16
      row[i + dx] += f * 7
      next[i - dx] += f * 3
      next[i] += f * 5
      next[i + dx] += f
    },
  }
}
export function bitmapSamples(gray, w, h, op, resolution = 72, pattern) {
  const method = op.dithering ?? 'threshold'
  const result = new Uint8Array(w * h)
  const tone = number(op.threshold ?? 128, 0, 255)
  const diffuse = method === 'diffusion' ? diffusion(w, 1) : null
  const at =
    method === 'halftone'
      ? halftone(op, resolution)
      : method === 'noise'
        ? (x, y) => noise(x, y, 97)
        : method === 'pattern'
          ? screenThreshold
          : method === 'custom'
            ? pattern
            : null
  check(at || diffuse || method === 'threshold', '请选择有效的位图方法或自定图案')
  for (let y = 0; y < h; y++) {
    diffuse?.start()
    const step = diffuse && y & 1 ? -1 : 1
    for (let x = step === 1 ? 0 : w - 1; x >= 0 && x < w; x += step) {
      const i = y * w + x
      const v = gray[i] + (diffuse?.value(x, 0) ?? 0)
      const t = at ? Math.max(0.01, Math.min(254.99, 255 * at(x, y))) : tone
      result[i] = v >= t ? 255 : 0
      if (diffuse) diffuse.send(x, 0, v - result[i], step)
    }
  }
  return result
}
