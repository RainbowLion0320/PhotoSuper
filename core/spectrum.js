// Normalized screen hue, saturation, brightness and RGB. Preserve the hue
// at gray and both hue and saturation at black so the next drag is stable.
import { hueOf, hexColor, parseHex } from './colors.js'

export const spectrumAxes = ['h', 's', 'v', 'r', 'g', 'b']
export const spectrumScales = [360, 100, 100, 255, 255, 255]
export const spectrumPlanes = [
  [1, 2],
  [0, 2],
  [0, 1],
  [5, 4],
  [5, 3],
  [3, 4],
]
function intensity(h, s, v, shift) {
  const k = (shift + h * 6) % 6
  return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))
}
function convert(state, axis) {
  if (axis < 3) {
    const [h, s, v] = state
    state[3] = intensity(h, s, v, 5)
    state[4] = intensity(h, s, v, 3)
    state[5] = intensity(h, s, v, 1)
  } else {
    const r = state[3],
      g = state[4],
      b = state[5],
      lo = Math.min(r, g, b),
      hi = Math.max(r, g, b)
    if (hi !== lo) state[0] = hueOf(r, g, b, lo, hi)
    if (hi !== 0) state[1] = (hi - lo) / hi
    state[2] = hi
  }
  return state
}
export function colorState(hex, previous = [0, 0]) {
  const { r, g, b } = parseHex(hex)
  return convert([previous[0], previous[1], 0, r / 255, g / 255, b / 255], 3)
}
export function colorHex(state) {
  return hexColor({ fr: state[3], fg: state[4], fb: state[5] })
}
export function adjustColor(input, channel, value) {
  const state = input.slice()
  state[channel] = Math.max(0, Math.min(1, value))
  return convert(state, channel)
}
export function colorAt(input, axis, x, y) {
  if (x == null) return adjustColor(input, axis, 1 - y)
  const [a, b] = spectrumPlanes[axis],
    state = input.slice()
  state[a] = Math.max(0, Math.min(1, x))
  state[b] = Math.max(0, Math.min(1, 1 - y))
  return convert(state, axis)
}
export function drawSpectrum(image, input, axis, slider = false) {
  const { data, width, height } = image
  const [a, b] = spectrumPlanes[axis],
    state = input.slice()
  // The hue strip always presents the full primary colors.
  if (slider && axis === 0) state[1] = state[2] = 1
  for (let y = 0, p = 0; y < height; y++) {
    state[slider ? axis : b] = 1 - y / (height - 1)
    for (let x = 0; x < width; x++, p += 4) {
      if (!slider) state[a] = x / (width - 1)
      if (axis < 3) convert(state, axis)
      data[p] = Math.round(state[3] * 255)
      data[p + 1] = Math.round(state[4] * 255)
      data[p + 2] = Math.round(state[5] * 255)
      data[p + 3] = 255
    }
  }
  return image
}
