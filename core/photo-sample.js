import { check, number } from './surface.js'
import { sampleColors } from './measurements.js'
import { clamp01 } from './blend.js'
import { toLinear, toSRGB, hexColor, labToXyzD50, linearToXyzD50, xyzD50ToLinear } from './colors.js'
import { workingLevel16 } from './precision-word.js'
import { sceneRGB, workingRGB } from './working-rgb.js'
import { inkLight } from './ink-light.js'

const white = [0.96422, 1, 0.82521]
function relativeXYZ(doc, s) {
  if (doc.mode === 'RGB') {
    const hdr = doc.depth === 32
    const space = hdr ? sceneRGB(doc.profile, true) : workingRGB(doc.profile)
    const v = s.nativeRgb.map((q, i) => {
      if (hdr) return q
      if (!space?.curves || doc.profile?.id === 'srgb') return toLinear(clamp01(q))
      return space.curves[i].input[workingLevel16(clamp01(q))]
    })
    if (space) return space.basis.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2])
    return linearToXyzD50(v).map((x, i) => x / white[i])
  }
  if (doc.mode === 'Lab') {
    const [L, a, b] = s.lab
    return labToXyzD50(L / 100, a / 128, b / 128).map((x, i) => x / white[i])
  }
  const press = inkLight(doc)
  if (press) {
    const xyz = []
    press.decode(...s.cmyk.map((v) => v / 100), xyz)
    return xyz.map((x, i) => x / white[i])
  }
  return linearToXyzD50(s.nativeRgb.map(toLinear)).map((x, i) => x / white[i])
}
// A neutral patch has equal paper-relative X, Y and Z. The filter applies
// a multiplier to each, so solve for their reciprocals. Normalize the
// strongest component to white. Use the lowest whole percent density
// that still keeps the swatch inside the display gamut.
export function neutralFilter(doc, s) {
  const xyz = relativeXYZ(doc, s)
  check(
    xyz.every((v) => v > 0.0005 && Number.isFinite(v)),
    '取样太暗，请点选应为灰色或白色的区域',
  )
  const dye = xyzD50ToLinear(xyz.map((v, i) => white[i] / v))
  const max = Math.max(...dye)
  const strength = 1 - Math.min(...dye) / max
  check(strength > 0.006, '取样已接近中性，无需校色')
  check(strength <= 1.001, '取样颜色过饱和，请换一处接近灰色或白色的区域')
  const density = Math.min(100, Math.ceil(strength * 100)) / 100
  const [r, g, b] = dye.map((v) => 255 * toSRGB(clamp01(1 + (v / max - 1) / density)))
  return { color: hexColor({ r, g, b }), density, preserveLuminosity: true }
}
export function samplePhoto(doc, options) {
  const { method, x, y, radius = 0 } = options
  check(method === 'sample' || method === 'neutralize', '请选择取色或中和偏色')
  check(
    Object.keys(options).every((k) => ['method', 'x', 'y', 'radius'].includes(k)),
    '照片滤镜取样只接受坐标和半径',
  )
  number(x, 0, doc.width - 1, true)
  number(y, 0, doc.height - 1, true)
  number(radius, 0, 50, true)
  check(method !== 'neutralize' || doc.mode !== 'Grayscale', '灰度文档没有可中和的偏色')
  const [s] = sampleColors(doc, [{ x, y }], 2 * radius + 1)
  check(s.opacity > 0, '取样区域透明，请换个位置')
  const settings = method === 'neutralize' ? neutralFilter(doc, s) : { color: s.hex }
  return { sample: s.hex, settings }
}
