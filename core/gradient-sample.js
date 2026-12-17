import { eachComponentTile } from './compositor.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { selectionWeight } from './selection-mask.js'
import { encodeLinear } from './precision.js'
import { hexColor } from './colors.js'
import { clamp01, lum } from './blend.js'
import { check, number } from './surface.js'

// The horizontal position in a gradient map is input luminosity. Average
// colors within fine luminance bins, then cluster adjacent bins by minimizing
// the increase in weighted within-cluster color error (Ward linkage).
export function sampleGradient(doc, count = 8) {
  number(count, 2, 64, true)
  const bins = Array.from({ length: 512 }, () => [0, 0, 0, 0, 0])
  const codec = separatedMode(doc) && processCodec(doc)
  const color = []
  eachComponentTile(
    doc,
    (a, b) => {
      for (let j = 0, i = 0; i < a.length; j++, i += 4) {
        let weight = clamp01(a[i + 3])
        if (doc.selection)
          weight *= selectionWeight(doc.selection, b.x + (j % b.w), b.y + Math.floor(j / b.w)) / 255
        if (!weight) continue
        let r = a[i],
          g = a[i + 1],
          v = a[i + 2]
        const L = clamp01(doc.mode === 'Lab' ? r : lum(r, g, v) * (doc.mode === 'CMYK' ? a.black[j] : 1))
        if (codec) {
          codec.decode(1 - r, 1 - g, 1 - v, 1 - (a.black?.[j] ?? 1), color)
          r = color[0] / 255
          g = color[1] / 255
          v = color[2] / 255
        } else if (doc.depth === 32) {
          r = encodeLinear(r)
          g = encodeLinear(g)
          v = encodeLinear(v)
        }
        const bin = bins[Math.round(L * 511)]
        bin[0] += weight
        bin[1] += weight * L
        bin[2] += weight * clamp01(r)
        bin[3] += weight * clamp01(g)
        bin[4] += weight * clamp01(v)
      }
    },
    true,
    doc.selection || undefined,
  )
  const groups = bins.filter((b) => b[0] > 0)
  check(groups.length, '取样区域没有可见像素')
  for (const row of groups) for (let i = 1; i <= 4; i++) row[i] /= row[0]
  const n = groups.length
  while (groups.length > count) {
    let score = Infinity,
      best = 0
    for (let j = 1; j < groups.length; j++) {
      const a = groups[j - 1],
        b = groups[j]
      let d = 0
      for (let k = 1; k < 5; k++) d += (a[k] - b[k]) ** 2
      d *= (a[0] * b[0]) / (a[0] + b[0])
      if (d < score) {
        score = d
        best = j
      }
    }
    const a = groups[best - 1],
      b = groups[best]
    for (let k = 1; k < 5; k++) a[k] = (a[k] * a[0] + b[k] * b[0]) / (a[0] + b[0])
    a[0] += b[0]
    groups.splice(best, 1)
  }
  const stops = groups.map(([, offset, fr, fg, fb]) => ({
    offset: Math.round(offset * 4096) / 4096,
    color: hexColor({ fr, fg, fb }),
    midpoint: 0.5,
  }))
  if (stops.length === 1) {
    stops[0].offset = 0
    stops.push({ ...stops[0], offset: 1 })
  }
  return {
    name: n === 1 ? '单色取样' : '影调取样',
    stops,
    smoothness: 0,
    method: 'classic',
    opacityStops: [
      { offset: 0, opacity: 1 },
      { offset: 1, opacity: 1 },
    ],
  }
}
