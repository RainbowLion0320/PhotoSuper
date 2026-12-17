import { inkLight } from './ink-light.js'
import { labToXyzD50, xyzD50ToLab } from './colors.js'
import { filterFactors } from './photo-color.js'
import { photoFilter } from './color-adjust.js'
import { clamp01, integerLum, restoreLuminosity } from './blend.js'
import { workingLevel16 } from './precision-word.js'
import { processFromRGB } from './process-pixels.js'

// The dye acts on D50 XYZ relative to paper white. A full unsigned word
// represents almost two whites. Bright blue Lab samples can exceed that.
function dye(f) {
  const paper = [0.96422, 1, 0.82521]
  return (xyz) => {
    for (let i = 0; i < 3; i++) {
      const component = Math.max(0, Math.min(65535, Math.round((xyz[i] * 32768) / paper[i])))
      // Saturated Lab blues can carry more than one white in the dye
      // as well. The product is written back to the unsigned XYZ word.
      xyz[i] = ((Math.round(component * f[i]) & 0xffff) * paper[i]) / 32768
    }
    return xyz
  }
}
export function processPhotoFilter(a, doc, codec) {
  const high = doc.depth === 16
  const level = high ? (v) => workingLevel16(clamp01(v)) / 32768 : (v) => Math.round(clamp01(v) * 255) / 255
  const filter = dye(filterFactors(a))
  const max = high ? 32768 : 255
  if (doc.mode === 'Lab') {
    const scale = high ? 1 : 255 / 256
    // Lab byte a/b samples are exact multiples of 128 working levels.
    // Round the L conversion on input and all three coordinates before
    // reducing to bytes. Otherwise many half steps fall on the wrong side.
    const grid = high ? (v) => v : (v) => Math.round(v * 32768) / 32768
    const axis = high
      ? (v) => clamp01((v + 1) / 2)
      : (v) => clamp01(Math.round(grid((v + 1) / 2) * 256) / 255)
    return (out, l, x, y) => {
      const xyz = labToXyzD50(grid(level(l)), level(x) * 2 * scale - 1, level(y) * 2 * scale - 1)
      const value = xyzD50ToLab(filter(xyz))
      out[0] = a.preserveLuminosity ? l : grid(value[0])
      out[1] = axis(value[1])
      out[2] = axis(value[2])
      out[3] = 1
    }
  }
  const press = inkLight(doc)
  const fallback =
    !press && processFromRGB(codec, photoFilter({ ...a, preserveLuminosity: false }, doc.depth))
  // Photoshop separates an 8-bit press color through the same 15-bit
  // working grid as a 16-bit one. Round at both ends of that conversion
  // before restoring luminosity. A one-code change at a clipping boundary
  // can move another channel several codes during the chroma rescale.
  const pressLevel = high ? level : (v) => Math.round(level(v) * 32768) / 32768
  const xyz = []
  return (out, c, m, y, k) => {
    if (press) {
      press.decode(1 - pressLevel(c), 1 - pressLevel(m), 1 - pressLevel(y), 1 - pressLevel(k), xyz)
      filter(xyz)
      press.separateXYZ(xyz[0], xyz[1], xyz[2], out)
      for (let i = 0; i < 4; i++) {
        const word = Math.round(clamp01(out[i]) * 32768)
        out[i] = high ? word / 32768 : Math.round((word * 255) / 32768) / 255
      }
    } else fallback(out, c, m, y, k)
    if (a.preserveLuminosity) {
      // Match the luminosity of the three inverted chromatic plates
      // independently of process black, which keeps its input sample.
      const target = integerLum(level(c), level(m), level(y), max)
      restoreLuminosity(out, out[0], out[1], out[2], target, max)
      out[3] = k
    }
  }
}
