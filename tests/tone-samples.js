// Uniform integer steps followed by seeded colors. For threshold tests,
// sample mixtures within a couple of working levels of the decision.
import '../cli/engine.js'
import { createDocument as create, applyOperation as edit } from '../core/document.js'
import { processImage } from '../core/component-edit.js'
import { attachData, colorView } from '../core/precision.js'
export function toneRamp(mode, depth, level) {
  let w = 256,
    h = 256,
    d = create(w, h, '#ffffff', { mode, depth })
  let T = depth === 16 ? Uint16Array : Uint8ClampedArray
  let data = new T(w * h * 4)
  let n = mode === 'CMYK' ? 4 : mode === 'Grayscale' ? 1 : 3
  let planes = Array.from({ length: n }, () => new T(w * h)),
    max = depth === 16 ? 65535 : 255,
    half = depth === 16 ? 32768 : 128
  let state = 189333
  let random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  for (let j = 0; j < w * h; j++) {
    let x = depth === 16 ? Math.round((Math.min(j, 32768) * 65535) / 32768) : j % 256
    let edge
    if (level != null && ['RGB', 'CMYK'].includes(mode)) {
      let q = depth === 16 ? 32768 : 255,
        t = Math.round((level * q) / 255),
        r,
        g,
        b,
        k = mode === 'CMYK' ? Math.round(q * (level / 255 + (1 - level / 255) * random())) : q
      let attempt = 0
      while (true) {
        let target = (q * t) / k
        r = Math.round(
          attempt > 6
            ? target + (random() - 0.5) * Math.min(q * 0.4, Math.max(6, (q - target + 1) * 2))
            : random() * q,
        )
        b = Math.round(
          attempt > 6
            ? target + (random() - 0.5) * Math.min(q * 0.4, Math.max(6, (q - target + 1) * 2))
            : random() * q,
        )
        r = Math.min(q, Math.max(0, r))
        b = Math.min(q, Math.max(0, b))
        g = Math.round((target - 0.3 * r - 0.11 * b + random() * 3 - 1.5) / 0.59)
        if ((g >= 0 && g <= q) || attempt++ > 100) break
      }
      edge = [r, Math.max(0, Math.min(g, q)), b, k].map((v) => Math.round((v * max) / q))
    }
    for (let k = 0; k < n; k++) {
      let v =
        j <= (depth === 16 ? 32768 : 255)
          ? mode === 'Lab' && k
            ? half
            : k === 3
              ? max
              : x
          : Math.round(random() * max)
      planes[k][j] = edge ? edge[k] : v
    }
    for (let k = 0; k < 3; k++) data[4 * j + k] = (planes[k] || planes[0])[j]
    data[4 * j + 3] = max
  }
  let frame = { width: w, height: h, data }
  if (depth === 8) {
    frame = d.layers[0].canvas.getContext('2d').createImageData(w, h)
    frame.data.set(data)
  }
  d.layers[0].canvas = ['Lab', 'CMYK'].includes(mode)
    ? processImage(d, frame, planes)
    : depth === 8
      ? colorView(frame)
      : attachData(colorView(frame), frame)
  edit(d, { op: 'set', id: 1, name: 'Measurement' })
  return d
}
