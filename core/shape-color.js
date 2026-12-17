// Photoshop stores CMYC as positive ink percentages and LbCl as
// L* 0..100, a*/b* -128..127. ag-psd's public objects instead use
// byte-scale inks and normalized Lab with asymmetric chroma axes.
import { check, number } from './surface.js'
import { hexColor, parseHex, rgb, rgbToLab, toLinear } from './colors.js'
import { processCodec } from './process-pixels.js'
import { inkLight } from './ink-light.js'
import { clamp01 } from './blend.js'

const nativeAxes = {
  CMYK: { c: [0, 100], m: [0, 100], y: [0, 100], k: [0, 100] },
  Lab: { l: [0, 100], a: [-128, 127], b: [-128, 127] },
}
export const shapeAxes = (doc) => (Object.hasOwn(nativeAxes, doc?.mode) ? nativeAxes[doc.mode] : undefined)
const rounded = (x) => Math.round(x * 100) / 100
const labAxis = (v) => v / (v > 0 ? 127 : 128)
const labValue = (v) => v * (v > 0 ? 127 : 128)
const inkByte = (v) => (v * 255) / 100
export const sameSpace = (d, c) =>
  c && typeof c === 'object' && ((d?.mode === 'CMYK' && 'c' in c) || (d?.mode === 'Lab' && 'l' in c))

// Descriptor swatches use the perceptual press table for foreign RGB.
// Keep the full signed Lab space or all four inks through compositing.
export function shapeComponents(doc, color) {
  if (doc.mode === 'CMYK') {
    if (sameSpace(doc, color))
      return ['c', 'm', 'y', 'k'].map((k) => Math.round((color[k] * 10000) / 255) / 10000)
    const light = !doc.inkOutput && inkLight(doc)
    if (light) return light.encode(...rgb(color).map(toLinear), []).map((x) => clamp01(1 - x))
    const out = []
    processCodec(doc).encode(...rgb(color), out)
    return out
  }
  if (sameSpace(doc, color))
    return [
      Math.round(color.l * 10000) / 10000,
      rounded(labValue(color.a)) / 128,
      rounded(labValue(color.b)) / 128,
    ]
  return rgbToLab(...rgb(color))
}

export function shapeValues(doc, color) {
  if (!shapeAxes(doc) || !color) return
  const v = shapeComponents(doc, color)
  if (doc.mode === 'CMYK') {
    const [c, m, y, k] = v.map((x) => rounded(clamp01(x) * 100))
    return { c, m, y, k }
  }
  const [l, a, b] = v
  const axis = (x) => rounded(Math.min(127, Math.max(-128, x * 128)))
  return { l: rounded(clamp01(l) * 100), a: axis(a), b: axis(b) }
}

// Both byte and word vector colors go through Photoshop's working grid.
export function shapeSample(x, depth) {
  const v = Math.round(clamp01(x) * 32768)
  const max = depth === 8 ? 255 : 65535
  return Math.round((v * max) / 32768) / max
}
export function shapeDevice(doc, color) {
  const c = shapeComponents(doc, color)
  const v = doc.mode === 'Lab' ? [c[0], (c[1] + 1) / 2, (c[2] + 1) / 2, 1] : c.map((x) => 1 - x)
  return v.map((x) => shapeSample(x, doc.depth))
}
export function shapeHex(doc, color) {
  if (!sameSpace(doc, color)) return hexColor(color)
  const codec = processCodec(doc)
  const out = []
  codec.decode(...shapeDevice(doc, color).map((x) => 1 - x), out)
  return hexColor({ r: out[0], g: out[1], b: out[2] })
}

export function shapeColor(doc, value, prior) {
  const axes = shapeAxes(doc)
  if (typeof value === 'string') {
    const rgbColor = parseHex(value)
    if (!axes) return rgbColor
    if (sameSpace(doc, prior) && shapeHex(doc, prior) === hexColor(rgbColor)) return prior
    value = shapeValues(doc, rgbColor)
  }
  check(
    axes && value && typeof value === 'object' && !Array.isArray(value),
    '请选择六位十六进制颜色，或输入与文档模式相符的 CMYK、Lab 数值',
  )
  const keys = Object.keys(axes)
  check(
    Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k)),
    doc.mode + ' 颜色需要完整的 ' + keys.join('、') + ' 分量',
  )
  const values = keys.map((k) => rounded(number(value[k], ...axes[k])))
  // Preserve higher-precision fields on a repeated submit.
  if (sameSpace(doc, prior)) {
    const old = shapeValues(doc, prior)
    if (keys.every((k, i) => old[k] === values[i])) return prior
  }
  if (doc.mode === 'CMYK') {
    const [c, m, y, k] = values.map(inkByte)
    return { c, m, y, k }
  }
  const [l, a, b] = values
  return { l: l / 100, a: labAxis(a), b: labAxis(b) }
}
