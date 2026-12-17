import { check, number, surface } from './surface.js'
import { hueOf } from './colors.js'
import { eachComponentTile } from './compositor.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { encodeLinear } from './precision.js'
import { selectionWeight } from './selection-mask.js'
import { clamp01 } from './blend.js'
import { turn, angleDelta, labAngle, labRanges, rangeSettings, hueZones, nearestRange } from './hue-range.js'

function components(doc, c, x, y, z) {
  if (doc.mode === 'Lab') {
    const a = y - c.neutral,
      b = z - c.neutral
    const r = Math.max(Math.abs(a), Math.abs(b))
    return r < 1e-6 ? null : { chroma: Math.min(1, 2 * r), angle: labRanges(labAngle(a, b, r)) }
  }
  const hi = Math.max(x, y, z),
    lo = Math.min(x, y, z)
  if (hi - lo < 1e-6) return null
  return { chroma: Math.min(1, hi - lo), angle: hueOf(x, y, z, lo, hi) }
}
function rgbFor(doc, codec, sums, weight) {
  const [x, y, z, k] = sums.map((x) => x / weight)
  const out = [x, y, z]
  if (codec) codec.decode(1 - x, 1 - y, 1 - z, 1 - k, out)
  return out.map((v) => Math.round(255 * clamp01(codec ? v / 255 : doc.depth === 32 ? encodeLinear(v) : v)))
}
const hex = (rgb) => '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('')
export function sampleHue(doc, x, y, radius = 0) {
  number(x, 0, doc.width - 1, true)
  number(y, 0, doc.height - 1, true)
  number(radius, 0, 50, true)
  const left = Math.max(0, x - radius),
    top = Math.max(0, y - radius)
  const region = {
    x: left,
    y: top,
    width: Math.min(x + radius + 1, doc.width) - left,
    height: Math.min(y + radius + 1, doc.height) - top,
  }
  const codec = separatedMode(doc) && processCodec(doc)
  const sums = [0, 0, 0, 0]
  let n = 0
  eachComponentTile(
    doc,
    (a) => {
      for (let j = 0, i = 0; i < a.length; i += 4, j++) {
        const w = clamp01(a[i + 3])
        if (!w) continue
        for (let k = 0; k < 3; k++) sums[k] += w * a[i + k]
        if (a.black) sums[3] += w * a.black[j]
        n += w
      }
    },
    true,
    region,
  )
  check(n > 0, '当前位置没有可见颜色')
  const rgb = rgbFor(doc, codec, sums, n)
  const value = components(doc, codec, sums[0] / n, sums[1] / n, sums[2] / n)
  return {
    x,
    y,
    radius,
    color: hex(rgb),
    hue: value ? turn(Math.round(value.angle * 360)) : null,
    chroma: value?.chroma ?? 0,
  }
}
// Chromatic mass, alpha and selection coverage all contribute. Bin on
// native process hue, then estimate contiguous peaks on the circle.
export function dominantColors(doc) {
  const codec = separatedMode(doc) && processCodec(doc)
  const buckets = Array.from({ length: 360 }, () => ({ weight: 0, area: 0, values: [0, 0, 0, 0] }))
  let visible = 0,
    mass = 0
  if (!['RGB', 'Lab', 'CMYK'].includes(doc.mode)) return { colors: [], visible: 0, settings: {} }
  eachComponentTile(
    doc,
    (a, box) => {
      for (let j = 0, i = 0; i < a.length; j++, i += 4) {
        let w = clamp01(a[i + 3])
        if (!w) continue
        if (doc.selection)
          w *= selectionWeight(doc.selection, box.x + (j % box.w), box.y + Math.floor(j / box.w)) / 255
        if (!w) continue
        visible += w
        const c = components(doc, codec, a[i], a[i + 1], a[i + 2])
        if (!c || c.chroma < 0.018) continue
        const target = buckets[turn(Math.round(c.angle * 360))]
        target.area += w
        w *= Math.sqrt(c.chroma)
        if (codec && !codec.lab) w *= clamp01(a.black[j])
        mass += w
        target.weight += w
        for (let k = 0; k < 3; k++) target.values[k] += w * a[i + k]
        if (a.black) target.values[3] += w * a.black[j]
      }
    },
    true,
  )
  const colors = [],
    available = hueZones.slice(),
    settings = {}
  if (!mass) return { visible, colors, settings }
  const kernel = Array.from({ length: 35 }, (_, i) => Math.exp(-((i - 17) ** 2) / 112))
  const strength = buckets.map((_, i) =>
    kernel.reduce((s, v, j) => s + v * buckets[turn(i + j - 17)].weight, 0),
  )
  const peaks = []
  while (peaks.length < 6) {
    const peak = strength.indexOf(Math.max(...strength))
    if (strength[peak] < mass * 0.003) break
    peaks.push(peak)
    for (let i = -25; i <= 25; i++) strength[turn(peak + i)] = 0
  }
  for (const p of peaks) {
    const values = [0, 0, 0, 0]
    let weight = 0,
      area = 0,
      offset = 0,
      spread = 0
    for (let d = -30; d <= 30; d++) {
      const angle = turn(p + d),
        b = buckets[angle]
      if (
        !b.weight ||
        peaks.some(
          (q) =>
            q !== p &&
            (Math.abs(angleDelta(q, angle)) < Math.abs(d) ||
              (Math.abs(angleDelta(q, angle)) === Math.abs(d) && q < p)),
        )
      )
        continue
      area += b.area
      const w = Math.exp((-d * d) / 450)
      weight += w * b.weight
      offset += d * w * b.weight
      spread += d * d * w * b.weight
      for (let k = 0; k < 4; k++) values[k] += w * b.values[k]
    }
    if (!weight) continue
    const hue = turn(Math.round(p + offset / weight))
    const zone = nearestRange({}, hue, available)
    available.splice(available.indexOf(zone), 1)
    const radius = Math.round(
      Math.max(7, Math.min(22, Math.sqrt(Math.max(0, spread / weight - (offset / weight) ** 2)) * 1.65)),
    )
    const fade = Math.min(24, 12 + Math.round(radius * 0.6))
    const range = [-radius - fade, -radius, radius, radius + fade].map((x) => turn(x + hue))
    const color = hex(rgbFor(doc, codec, values, weight))
    colors.push({ zone, hue, color, range, area, percent: (100 * area) / visible })
    Object.assign(settings, rangeSettings(zone, range))
  }
  return { colors, visible, settings }
}
export function colorStrip(list) {
  const c = surface(600, 100),
    ctx = c.getContext('2d')
  for (let i = 0; i < list.length; i++) {
    const x = Math.floor((c.width * i) / list.length),
      right = Math.floor((c.width * (i + 1)) / list.length)
    ctx.fillStyle = list[i].color
    ctx.fillRect(x, 0, right - x, c.height)
  }
  return c
}
