import { check, number } from './surface.js'
import { calibrate, interpolate } from './hdr-response.js'
import { clamp01 } from './blend.js'
import { straightData, normalizedOutput } from './precision.js'
import { rawFrame, pixelsToCanvas } from './field-pixels.js'
import { maxSample } from './channel-bytes.js'

// Values from a promoted 8/16 bit source must go back through its encoding
// before applying a measured camera response. Native floating point frames
// are already linear, including their negative and above-white samples.
function frameFor(layer, depth, item) {
  const pixels = straightData(layer.canvas) || rawFrame(layer.canvas, depth)
  const { width, height, data } = pixels
  const scale = maxSample(data instanceof Float32Array ? 32 : data instanceof Uint16Array ? 16 : 8)
  const linear = !!item.linear
  const code = linear ? (v) => v / scale : scale === 1 ? (v) => clamp01(v) ** (1 / 2.2) : (v) => v / scale
  const left = layer.left || 0,
    top = layer.top || 0
  return {
    left,
    top,
    width,
    height,
    data,
    scale,
    linear,
    bounded: !linear || !!item.sensor,
    code,
    ev: item.ev,
    camera: item.camera,
    at(x, y) {
      return x < left || x >= left + width || y < top || y >= top + height
        ? -1
        : 4 * ((y - top) * width + x - left)
    },
  }
}
function exposureMap(frame, calibration, index) {
  const { curves, ev, base } = calibration
  const gain = 2 ** (base - ev[index])
  const linear = frame.linear
  const floor = calibration.black.map((v) => (linear ? 0 : Math.max(v, 1 / 255)))
  const toe = floor.map((v) => (linear ? 0.006 : v + 0.065))
  const low = curves.map((c, i) => gain * (linear ? toe[i] : interpolate(c, toe[i])))
  const high = curves.map((c) => gain * (linear ? 0.978 : interpolate(c, 0.978)))
  const lut = linear
    ? null
    : curves.map((curve) =>
        Float64Array.from(
          { length: frame.scale === 255 ? 256 : 65536 },
          (_, i) => gain * interpolate(curve, i / (frame.scale === 255 ? 255 : 65535)),
        ),
      )
  const size = lut?.[0].length - 1
  return {
    ...frame,
    gain,
    high,
    low,
    toe,
    read(c, v) {
      return linear ? v * gain : lut[c][Math.round(v * size)]
    },
    weight(c, v) {
      if (linear) return frame.bounded ? clamp01(Math.min(v * 40, (1 - v) * 16)) : 1
      const w = Math.min(1, (v - floor[c]) * 3, (1 - v - 1 / 255) * 4)
      return w > 0 ? w * w : 0
    },
  }
}
function soften(mask, width, height, r) {
  if (!r) return
  const tmp = new Uint8Array(mask.length)
  const pass = (a, b, w, h, s, t) => {
    for (let i = 0; i < h; i++) {
      const p = i * t
      let from = 0,
        to = 0,
        sum = 0
      for (let j = 0; j < w; j++) {
        while (to < w && to <= j + r) sum += a[p + s * to++]
        while (from < j - r) sum -= a[p + s * from++]
        b[p + j * s] = Math.min(255, Math.round(sum / (to - from)))
      }
    }
  }
  pass(mask, tmp, width, height, 1, width)
  const soft = new Uint8Array(mask.length)
  pass(tmp, soft, height, width, width, 1)
  for (let i = 0; i < mask.length; i++)
    mask[i] = Math.max(mask[i], Math.min(255, Math.round((soft[i] - 18) * 1.5)))
}
// A saturated sample constrains the *lower* bound of the true radiance.
// Treating it as an exact value makes static highlights look like movement.
function disagreement(m, ref, x, y, cut) {
  const p = ref.at(x, y)
  if (p < 0 || ref.data[p + 3] < 0.99 * ref.scale) return 0
  let difference = 0
  for (let j = 0; j < m.length; j++) {
    const f = m[j],
      k = f.at(x, y)
    if (f === ref || k < 0 || f.data[k + 3] < 0.99 * f.scale) continue
    for (let c = 0; c < 3; c++) {
      const u = ref.code(ref.data[p + c]),
        v = f.code(f.data[k + c])
      const a = ref.read(c, u),
        b = f.read(c, v)
      if (ref.bounded && ((u > 0.94 && b >= ref.high[c]) || (u < ref.toe[c] && b <= ref.low[c]))) continue
      if (f.bounded && ((v > 0.94 && a >= f.high[c]) || (v < f.toe[c] && a <= f.low[c]))) continue
      const uncertain =
        (ref.bounded && (u > 0.94 || u < ref.toe[c])) || (f.bounded && (v > 0.94 || v < f.toe[c]))
      const floor = (ref.bounded ? ref.low[c] : 0) + (f.bounded ? f.low[c] : 0) + 1e-8
      const ratio = (Math.max(a, b, 0) + floor) / (Math.max(0, Math.min(a, b)) + floor)
      difference = Math.max(difference, uncertain ? Math.sqrt(ratio) : ratio)
    }
  }
  return Math.round(255 * clamp01((difference - cut) / Math.max(0.1, (cut - 1) * 0.75)))
}
function radiance(m, width, height, calibration, options) {
  const result = normalizedOutput(width, height, 32)
  const { data } = result
  const colors = new Float64Array(3),
    total = new Float64Array(3)
  const fallback = new Float64Array(3),
    rank = new Float64Array(3)
  const ref = m[calibration.reference - 1]
  const cut = 2 ** number(options.threshold ?? 0.65, 0.05, 6)
  const ghost = options.deghost ? new Uint8Array(width * height) : null
  if (ghost) {
    for (let i = 0, y = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) ghost[i] = disagreement(m, ref, x, y, cut)
    soften(ghost, width, height, number(options.feather ?? 2, 0, 64, true))
  }
  let changed = 0,
    hi = 0,
    lo = Infinity,
    above = 0,
    covered = 0,
    clipped = 0,
    peak = 0
  const histogram = new Uint32Array(256)
  for (let y = 0, i = 0, p = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++, p += 4) {
      colors.fill(0)
      total.fill(0)
      rank.fill(-Infinity)
      fallback.fill(0)
      let alpha = 0
      for (let j = 0; j < m.length; j++) {
        const f = m[j],
          k = f.at(x, y)
        if (k < 0) continue
        const opacity = f.data[k + 3] / f.scale
        if (!(opacity > 0)) continue
        alpha = Math.max(alpha, opacity)
        for (let c = 0; c < 3; c++) {
          const v = f.code(f.data[k + c]),
            light = f.read(c, v)
          check(Number.isFinite(light), '输入照片含有非有限值，无法合成 HDR')
          const w = f.weight(c, v) * opacity
          colors[c] += light * w
          total[c] += w
          // If every shot clips, a white sample gives a real lower bound.
          // For an entirely dark pixel prefer the longest exposure.
          if (w === 0) {
            const score = v > 0.5 ? f.gain : -f.gain
            if (score > rank[c]) {
              rank[c] = score
              fallback[c] = light
            }
          }
        }
      }
      if (!alpha) continue
      covered++
      if (!total[0] || !total[1] || !total[2]) clipped++
      let blend = ghost ? ghost[i] / 255 : 0
      const k = blend ? ref.at(x, y) : -1
      if (k < 0 || ref.data[k + 3] <= 0) blend = 0
      if (blend && ref.bounded) {
        const max = Math.max(ref.code(ref.data[k]), ref.code(ref.data[k + 1]), ref.code(ref.data[k + 2]))
        if (max > 0.96 || max < 0.09) blend *= clamp01((disagreement(m, ref, x, y, cut) - 32) / 128)
      }
      if (blend) {
        blend *= ref.data[k + 3] / ref.scale
        changed++
      }
      if (ghost) ghost[i] = Math.round(255 * blend)
      for (let c = 0; c < 3; c++) {
        let value = total[c] > 0 ? colors[c] / total[c] : fallback[c]
        if (blend) value += (ref.read(c, ref.code(ref.data[k + c])) - value) * blend
        data[p + c] = value
        check(Number.isFinite(data[p + c]), '曝光超出单精度浮点范围')
        peak = Math.max(peak, value)
      }
      data[p + 3] = clamp01(alpha)
      const lum = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]
      if (Math.max(data[p], data[p + 1], data[p + 2]) > 1) above++
      if (lum > 0) {
        hi = Math.max(lum, hi)
        lo = Math.min(lum, lo)
      }
      histogram[Math.floor(255 * clamp01((Math.log2(Math.max(1e-12, lum)) + 16) / 32))]++
    }
  check(covered, '所有曝光都在画布外或完全透明')
  const range = hi > 0 ? Math.log2(hi / lo) : 0
  return {
    pixels: result,
    ghost,
    stats: { changed, covered, clipped, above, peak, range, histogram: Array.from(histogram) },
  }
}
export function mergeRadiance(doc, items, settings = {}) {
  const { width, height, depth } = doc
  check(
    doc.mode === 'RGB' && items.length === doc.layers.length && items.length >= 2 && items.length <= 64,
    '合并 HDR 需要 2 到 64 张 RGB 照片',
  )
  const frames = doc.layers.map((l, i) => frameFor(l, depth, items[i]))
  const calibration = calibrate(frames, width, height, settings)
  const maps = frames.map((frame, index) => exposureMap(frame, calibration, index))
  const { pixels, ghost, stats } = radiance(maps, width, height, calibration, settings)
  return { canvas: pixelsToCanvas(pixels), ghost, hdr: { ...calibration, ...stats } }
}
