import { number } from './surface.js'
import { coverageBytes, packedSelection, selectionWeight } from './selection-mask.js'
import { pointDistance, hdrCoordinate } from './wand-distance.js'
import { rangeDistance } from './selection-range.js'
import { wandSource } from './wand-source.js'

export const wandMatches = { photoshop: 'Photoshop', channels: '原始通道', display: '预览 RGB' }

// 4-connected scanline flood. Mark spans at enqueue time so a busy row
// can never enqueue the same seed twice. The temporary stack scales with
// the number of unfinished ranges rather than the number of pixels.
export function connected(mask, w, h, seeds, threshold = 128) {
  const stack = []
  function visit(i) {
    if (mask[i] !== 1) return
    const base = i - (i % w)
    let l = i,
      r = i
    while (l > base && mask[l - 1] === 1) l--
    while (r + 1 < base + w && mask[r + 1] === 1) r++
    mask.fill(2, l, r + 1)
    stack.push(l, r)
    return r
  }
  function drain() {
    while (stack.length) {
      const r = stack.pop(),
        l = stack.pop()
      for (const step of [-w, w]) {
        if (l + step < 0 || l + step >= mask.length) continue
        for (let j = l + step; j <= r + step; j++) if (mask[j] === 1) j = visit(j)
      }
    }
  }
  if (typeof seeds === 'number') {
    visit(seeds)
    drain()
  } else
    for (let i = 0; i < mask.length; i++)
      if (mask[i] === 1 && seeds[i] >= threshold) {
        visit(i)
        drain()
      }
  for (let i = 0; i < mask.length; i++) mask[i] = mask[i] === 2 ? 1 : 0
  return mask
}

// The point and the averaging box use the same alpha-weighted straight
// samples, including values outside [0,1] in a linear HDR document.
function reference(source, doc, x, y, r, alphaValue) {
  const left = Math.max(x - r, 0),
    top = Math.max(y - r, 0)
  const box = {
    x: left,
    y: top,
    width: Math.min(doc.width, x + r + 1) - left,
    height: Math.min(doc.height, y + r + 1) - top,
  }
  let a = 0,
    c = 0,
    m = 0,
    b = 0,
    k = 0
  source.each(box, (_, red, green, blue, black, alpha) => {
    alpha = alphaValue(alpha)
    if (alpha <= 0) return
    a += alpha
    c += red * alpha
    m += green * alpha
    b += blue * alpha
    k += black * alpha
  })
  if (!a) return null
  const quantize = source.depth === 32 ? Math.fround : Math.round
  return [c, m, b, k].map((v) => quantize(v / a))
}

// Keep the entire connected interior opaque. Only one ring outside it can
// receive fractional coverage. Do not include hidden colors or cross the
// selection boundary in the contrast estimate.
function edges(mask, dist, w, h) {
  let sum = 0,
    n = 0
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (mask[i] || dist[i] === 255) continue
      const up = y ? i - w : i,
        down = y + 1 < h ? i + w : i
      // Count runs entering this pixel from the rows above and below.
      // When neither row covers x, the left and right ends of adjacent
      // runs can still contribute separately across a one-pixel gap.
      let sides = mask[up] + mask[down]
      if (!sides) {
        if (x && (mask[i - 1] || mask[up - 1] || mask[down - 1])) sides++
        if (x + 1 < w && (mask[i + 1] || mask[up + 1] || mask[down + 1])) sides++
      }
      if (sides) {
        n += sides
        sum += sides * dist[i]
        dist[i] |= 128
      }
    }
  }
  const radius = n ? Math.min(127, 1 + 2 * Math.ceil(sum / n - 0.5)) : 1
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) mask[i] = 255
    else if (dist[i] & 128) mask[i] = Math.max(0, Math.round((255 * (radius - (dist[i] & 127))) / radius))
  }
}

export function wandRegion(doc, layer, o, image, selection = null) {
  const { width, height } = doc
  const x = selection ? 0 : number(o.x, 0, width - 1, true),
    y = selection ? 0 : number(o.y, 0, height - 1, true)
  const radius = selection ? 0 : number(o.sampleSize ?? 1, 1, 101, true) >> 1
  const tolerance = number(o.tolerance ?? 32, 0, 255, !!selection)
  const source = wandSource(doc, layer, o.merged ?? !layer, image)
  const raw = o.colorMatch === 'channels' || (source.depth === 32 && !selection)
  // The Adobe tolerance scale also quantizes the transparency test. Native
  // matching must keep barely visible high-depth samples distinguishable.
  const alphaValue =
    !raw && source.depth === 16
      ? (v) => Math.round((((v + 1) >>> 1) * 255) / 32768)
      : !raw && source.depth === 32
        ? (v) => Math.min(255, Math.round(v * 255))
        : (v) => v
  const alphaMax = raw ? source.max : 255
  const seed = selection && coverageBytes(selection, doc)
  const aa = o.antialias !== false && !(raw && tolerance === 0)
  const target = !selection && reference(source, doc, x, y, radius, alphaValue)
  const distance = selection
    ? rangeDistance(source, selection, seed, tolerance, raw, alphaValue)
    : target && pointDistance(source, target, tolerance, raw)
  const mask = new Uint8ClampedArray(width * height)
  const dist = aa ? new Uint8Array(mask.length).fill(255) : null
  const box = (!selection && o.boundary) || { x: 0, y: 0, width, height }
  source.each(box, (i, c, m, b, k, a) => {
    if (box.mask && !selectionWeight(box, i % width, Math.floor(i / width))) return
    let diff
    // An empty sample searches for transparency itself. In a 32-bit
    // document its edge contrast uses the HDR color scale, whereas
    // the opacity of a color sample is always measured linearly.
    const hdrAlpha = !distance && !raw && source.depth === 32
    a = hdrAlpha ? hdrCoordinate(a) : alphaValue(a)
    if (!distance)
      diff = a <= 0 ? 0 : aa ? (hdrAlpha ? a >> 2 : Math.floor(127.5 * Math.min(1, a / alphaMax))) : 127
    else if (a <= 0) diff = 127
    else diff = distance(c, m, b, k)
    if (!diff) mask[i] = 1
    if (dist) dist[i] = diff
  })
  if (selection) {
    if (o.kind === 'grow') connected(mask, width, height, seed, 127)
  } else if (o.contiguous !== false) connected(mask, width, height, y * width + x)
  if (dist) edges(mask, dist, width, height)
  else for (let i = 0; i < mask.length; i++) mask[i] *= 255
  // Partial edge coverage adds to the prior selection just like adding
  // a second marquee. A maximum would lose part of the feather.
  if (seed) for (let i = 0; i < mask.length; i++) mask[i] += seed[i] * (1 - mask[i] / 255)
  return packedSelection(doc, { width, height, mask })
}
