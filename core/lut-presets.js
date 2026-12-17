// Original split-tone and colour-matrix looks. A saved layer contains
// the actual cube, so a receiving application needs no preset library.
import { check } from './surface.js'
import { clamp01 } from './blend.js'
import { writeLookup } from './lut-write.js'
const looks = {
  mantle: ['琥珀阳光', 1.09, 1.1, [0.02, 0.012, 0.04], [0.08, 0.019, -0.065]],
  ice: ['冰窗', 1.05, 0.86, [-0.07, 0.025, 0.075], [-0.025, 0.017, 0.047]],
  spruce: ['云杉林', 1.18, 0.75, [-0.045, 0.035, 0.04], [0.042, 0.048, -0.048]],
  porcelain: ['白瓷', 0.91, 0.69, [0.075, 0.056, 0.08], [0.025, 0.02, 0.055]],
  coast: ['海岸午后', 1.1, 1.18, [-0.06, 0.028, 0.072], [0.1, 0.038, -0.045]],
  copper: ['铜版', 1.22, 0.4, [0.02, -0.05, -0.06], [0.08, 0.01, -0.065]],
  carbon: ['银盐黑白', 1.22, 0, [0.015, 0.015, 0.015], [-0.03, -0.03, -0.03]],
  ink: ['靛蓝墨水', 1.32, 0.06, [0.045, 0.065, 0.15], [-0.03, -0.02, -0.04]],
  night: ['深蓝夜色', 1, 0.7, [-0.112, -0.058, 0.024], [-0.13, -0.045, 0.02], 1.39],
  punch: ['高饱和', 1.18, 1.28, [0, 0, 0], [0, 0, 0]],
  archive: ['旧相纸', 0.94, 0.75, [0.03, 0.037, 0.076], [0.029, -0.01, -0.083], 1.04],
  blossom: ['樱与雪', 0.93, 0.96, [0.082, 0.03, 0.045], [0.064, -0.009, 0.025], 0.88],
}
export const lookupPresets = Object.freeze(
  Object.fromEntries(Object.entries(looks).map(([k, [label]]) => [k, label])),
)
const saved = new Map()
export function presetLookup(id) {
  check(typeof id === 'string' && Object.hasOwn(looks, id), '找不到颜色查找预设')
  if (saved.has(id)) return saved.get(id)
  const [title, contrast, saturation, lo, hi, gamma = 1] = looks[id]
  const transform = {
    title,
    apply(out, r, g, b) {
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b,
        w = l * l * (3 - 2 * l)
      out[0] = r
      out[1] = g
      out[2] = b
      for (let c = 0; c < 3; c++) {
        const x = clamp01(l + (out[c] - l) * saturation) ** gamma
        const smooth = x * x * (3 - 2 * x)
        out[c] = clamp01(x + (contrast - 1) * (smooth - x) * 2 + (1 - w) * lo[c] + w * hi[c])
      }
    },
  }
  const { bytes } = writeLookup(transform, { grid: 17 })
  const item = { bytes, name: id + '.cube' }
  saved.set(id, item)
  return item
}
