// Pixel samplers can return exact packed file samples. Do not rederive
// their values from a rounded Lab/percentage readout or an RGB swatch.
import { check, number, color } from './surface.js'
import { screenSamples } from './paint-space.js'
import { rgb, hexColor } from './colors.js'
import { shapeColor, shapeDevice, shapeHex } from './shape-color.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { encodeLinear } from './precision.js'
import { maxSample } from './channel-bytes.js'
import { clamp01 } from './blend.js'

// Even at 8 bits a canvas loses straight RGB or gray when premultiplying
// low alpha. Carry the sampled file values through the next edit.
export const canSamplePaint = (d) =>
  !d.fixedChannels && (separatedMode(d) || d.depth > 8 || d.mode === 'RGB' || d.mode === 'Grayscale')
export function sampledColor(doc, normalized) {
  if (!canSamplePaint(doc)) return
  const { mode, depth } = doc
  const channels = normalized
    .slice(0, mode === 'CMYK' ? 4 : mode === 'Grayscale' ? 1 : 3)
    .map((v) => (depth === 32 ? Math.fround(v) : Math.round(clamp01(v) * maxSample(depth))))
  return { mode, depth, channels }
}
export function paintSwatch(doc, value) {
  const ink = separatedMode(doc)
  if (value && typeof value === 'object' && 'screen' in value) {
    check(Object.keys(value).length === 1, '屏幕色不能同时指定文档通道')
    const hex = color(value.screen)
    value = ink ? hex : screenSamples(doc, hex)
  }
  if (!value || typeof value !== 'object' || !('channels' in value)) {
    const color = shapeColor(doc, value)
    return ink
      ? { base: shapeDevice(doc, color), hex: shapeHex(doc, color) }
      : { base: rgb(color), hex: value }
  }
  const { mode, depth, channels } = value
  const count = mode === 'CMYK' ? 4 : mode === 'Grayscale' ? 1 : 3
  check(canSamplePaint(doc) && mode === doc.mode && depth === doc.depth, '取样颜色的模式和位深需要与文档一致')
  check(
    Object.keys(value).length === 3 && Array.isArray(channels) && channels.length === count,
    '取样颜色分量不完整',
  )
  const max = maxSample(depth)
  const base = Array.from(channels, (v) =>
    depth === 32
      ? encodeLinear(number(v, -3.4028234663852886e38, 3.4028234663852886e38))
      : number(v, 0, max, true) / max,
  )
  if (ink) {
    if (mode === 'Lab') base.push(1)
    const out = []
    processCodec(doc).decode(...base.map((v) => 1 - v), out)
    return { base, hex: hexColor({ r: out[0], g: out[1], b: out[2] }) }
  }
  if (count === 1) base.push(base[0], base[0])
  return { base, hex: hexColor({ fr: base[0], fg: base[1], fb: base[2] }) }
}
