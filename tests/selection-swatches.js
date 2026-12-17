// Shared layered inputs for wand, Grow and Similar host tests.
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  applyOperation as edit,
} from '../core/document.js'
import { maxSample, sampleType } from '../core/channel-bytes.js'
import { processImage } from '../core/component-edit.js'
import { pixelsToCanvas } from '../core/field-pixels.js'
import { separatedMode } from '../core/process-pixels.js'

const w = 337,
  h = 233
export const samples = [
  ['RGB', 8, [127, 83, 23], [127, 84, 23]],
  ['RGB', 16, [36500, 1214, 33344], [36500, 1218, 33344]],
  ['RGB', 32, [1.1, 0.45, 0.23], [4.1, 0.45, 0.23]],
  ['Grayscale', 8, [143], [144]],
  ['Grayscale', 16, [36700], [36704]],
  ['Grayscale', 32, [1.23], [3.71]],
  ['CMYK', 8, [0, 0, 0, 2], [0, 0, 0, 76]],
  ['CMYK', 16, [0, 0, 0, 3000], [0, 0, 0, 12805]],
  ['Lab', 8, [131, 0, 239], [131, 0, 250]],
  ['Lab', 16, [33400, 0, 61184], [33400, 0, 61188]],
]

export function createRamp(mode, depth, left, right) {
  const max = maxSample(depth),
    T = sampleType(depth)
  const d = create(w, h, '#ffffff', { mode, depth, psb: depth === 16 })
  edit(d, { op: 'set', id: 1, visible: false })
  const id = edit(d, { op: 'layer', name: 'Canvas' })
  const data = new T(w * h * 4),
    planes = left.map(() => new T(w * h))
  const ref = [0.56, 0.39, 0.68, 0.72]
  const pack = (v) => (depth === 32 ? v : Math.round(max * Math.min(1, Math.max(0, v))))
  let s = 38743
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let y = 0, j = 0; y < h; y++)
    for (let x = 0; x < w; x++, j++) {
      let alpha = max
      for (let i = 0; i < planes.length; i++) {
        let v
        if (y < 56) v = x < 60 ? left[i] : x < 120 ? right[i] : pack(ref[i])
        else if (y === 56) v = pack(0.12)
        else if (y < 95) v = pack(i === y % 5 ? x / (w - 1) : ref[i])
        else if (y < 156) {
          let t = x < 210 ? Math.hypot(x - 143, y - 112) : 0
          v = pack(ref[i] + (t < 18 ? 0 : t < 42 ? (random() - 0.5) * 0.5 : (x + y) % 7 === 0 ? 0.44 : 0))
        } else if (y < 209) v = pack(random())
        else v = pack(ref[i])
        planes[i][j] = v
      }
      if (y >= 209) alpha = pack(x < 30 ? 0 : (x - 30) / 280)
      else if (y >= 156 && y % 3 === 1) alpha = pack(random())
      for (let k = 0; k < 3; k++) data[4 * j + k] = (planes[k] || planes[0])[j]
      data[4 * j + 3] = alpha
    }
  const p = { width: w, height: h, data }
  const l = d.layers[1]
  l.canvas = separatedMode(d) ? processImage(d, p, planes) : pixelsToCanvas(p)
  edit(d, { op: 'set', id, name: 'Canvas' })
  return open(save(d))
}
