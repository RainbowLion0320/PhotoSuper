import { profileOf, profileTags } from './color-profile.js'
import { toLinear } from './colors.js'
import { textLight } from './type-light-data.js'

// Match the ICC transfer itself. An embedded profile may have the same
// display name and a different curve, or three distinct channel curves.
let known
function neutralResponse(bytes) {
  if (!bytes) return textLight.untagged
  if (!known) {
    known = Object.keys(textLight).filter((id) => id !== 'untagged').map((id) =>
      [profileTags(profileOf(id).bytes).get('rTRC'), textLight[id]],
    )
  }
  for (const [tag, stops] of known)
    if (tag.length === bytes.length && tag.every((v, i) => bytes[i] === v)) return stops
  // IEC61966-2.1 v2, including Windows' system sRGB profile.
  if (bytes.length !== 2060) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (view.getUint32(0) !== 0x63757276 || view.getUint32(8) !== 1024) return
  for (let i = 0; i < 1024; i++)
    if (view.getUint16(12 + i * 2) !== Math.round(65535 * toLinear(i / 1023))) return
  return textLight.untagged
}

const max = 32768
const cache = new WeakMap()

function build(stops) {
  // 16-bit input interpolates directly between the 256 device levels.
  // Inversion uses a second table, sampled at 4096 intervals. Keep the
  // right edge of a flat range, especially near black on power profiles.
  const input = new Uint16Array(max + 1)
  for (let i = 0; i <= max; i++) {
    const x = (i * 255) / max
    const j = Math.min(254, Math.floor(x))
    input[i] = Math.round(stops[j] + (stops[j + 1] - stops[j]) * (x - j))
  }
  const output = new Uint16Array(max + 1)
  let i = 0
  for (let v = 0; v <= max; v += 8) {
    while (i < max && input[i + 8] <= v) i += 8
    output[v] = i === max ? i : i + Math.round(((v - input[i]) * 8) / (input[i + 8] - input[i]))
    if (v) {
      const left = output[v - 8]
      for (let j = 1; j < 8; j++) output[v - 8 + j] = left + Math.round(((output[v] - left) * j) / 8)
    }
  }
  return {
    byte: { input: stops, output, scale: 255 },
    word: { input, output, scale: max },
  }
}

export function nativeTypeLight(bytes, depth) {
  const stops = neutralResponse(bytes)
  if (!stops) return
  if (!cache.has(stops)) cache.set(stops, build(stops))
  const tables = cache.get(stops)
  return depth === 16 ? tables.word : tables.byte
}

const byteLevel = (v) => Math.max(0, Math.min(255, Math.round(v * 255)))
// Recover the original file word first. Near white, Float32 can round
// an even 16-bit sample up onto the next half-step of the 15-bit grid.
const wordLevel = (v) => Math.max(0, Math.min(max, (Math.round(v * 65535) + 1) >> 1))

export function mixTypeLevel({ input, output, scale }, bg, fg, weight) {
  const channel = scale === max ? wordLevel : byteLevel
  const start = channel(bg)
  const end = channel(fg)
  const t = channel(weight)
  if (!t) return bg
  if (t === scale) return fg
  const level = input[start] + Math.round(((input[end] - input[start]) * t) / scale)
  const result = output[level]
  const code = scale === max ? result : Math.round((result * scale) / max)
  return bg === fg && start === code ? bg : code / scale
}
