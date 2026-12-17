// Photoshop mixr v1 has four coefficients per row, followed by the
// constant. The fourth coefficient denotes black for CMYK documents.
import info from 'ag-psd/dist/additionalInfo.js'
import reader from 'ag-psd/dist/psdReader.js'
import writer from 'ag-psd/dist/psdWriter.js'
import { clamp01 } from './blend.js'

export const inks = ['cyan', 'magenta', 'yellow', 'black']
const fields = [...inks, 'constant']
function readMix(readerState, target, left) {
  if (left() < 14 || reader.readUint16(readerState) !== 1) throw new Error('通道混合器记录无效')
  const monochrome = !!reader.readUint16(readerState)
  const a = { ...target.adjustment, type: 'channel mixer', monochrome }
  const keys = monochrome ? ['gray'] : inks
  if (left() < 10 * keys.length) throw new Error('通道混合器记录不完整')
  for (const key of keys) {
    const row = {}
    for (const name of fields) row[name] = reader.readInt16(readerState)
    a[key] = row
  }
  if (left()) reader.skipBytes(readerState, left())
  target.adjustment = a
}
function writeMix(w, target) {
  const a = target.adjustment
  writer.writeUint16(w, 1)
  writer.writeUint16(w, +!!a.monochrome)
  for (let i = 0; i < 4; i++) {
    const row = a.monochrome ? (i === 0 ? a.gray : null) : a[inks[i]]
    for (const key of fields) writer.writeInt16(w, row?.[key] ?? (!a.monochrome && key === inks[i] ? 100 : 0))
  }
}
// Scoped to synchronous ag-psd invocations. Nested save/open of an RGB
// document must not inherit CMYK's handler.
const mix = info.infoHandlersMap.mixr
const defaults = { read: mix.read, write: mix.write }
export function mixerCodec(mode, callback) {
  const { read, write } = mix
  Object.assign(mix, mode === 4 ? { read: readMix, write: writeMix } : defaults)
  try {
    return callback()
  } finally {
    Object.assign(mix, { read, write })
  }
}
// mixr keeps signed integer percentages in the file. The host truncates
// each weight toward zero to ten fractional bits, then rounds the sum
// once. Do not quantize the descriptor or the underlying image channels.
export function channelMixer(a, depth, subtractive = false) {
  const keys = subtractive ? inks : ['red', 'green', 'blue']
  const weights = (a.monochrome ? ['gray'] : keys).map((name) => {
    const row = a[name]
    const weight = (key) => Math.trunc(((row?.[key] ?? (key === name ? 100 : 0)) * 1024) / 100) / 1024
    return [...keys.map(weight), weight('constant')]
  })
  if (depth === 32) {
    // Floating RGB retains negative and above-white values. The Constant
    // control is relative to half the reference white in this mode.
    return (p, r, g, b) => {
      for (let i = 0; i < 3; i++) {
        const w = weights[a.monochrome ? 0 : i]
        p[i] = r * w[0] + g * w[1] + b * w[2] + 0.5 * w[3]
      }
    }
  }
  const max = depth === 16 ? 32768 : 255
  const level = (v) => Math.round(v * max)
  const output = (v) => clamp01(Math.round(v) / max)
  if (subtractive)
    return (p, c, m, y, k) => {
      // The compositor carries inverted process plates. Mix amounts of
      // ink, so ties are rounded before returning to that representation.
      const C = max - level(c),
        M = max - level(m),
        Y = max - level(y),
        K = max - level(k)
      if (a.monochrome) p[0] = p[1] = p[2] = 1
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i]
        p[a.monochrome ? 3 : i] = 1 - output(C * w[0] + M * w[1] + Y * w[2] + K * w[3] + max * w[4])
      }
    }
  return (p, r, g, b) => {
    const R = level(r),
      G = level(g),
      B = level(b)
    for (let i = 0; i < 3; i++) {
      const w = weights[a.monochrome ? 0 : i]
      p[i] = output(R * w[0] + G * w[1] + B * w[2] + max * w[3])
    }
  }
}
