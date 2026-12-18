// Paint straight, native samples. Display canvases cannot carry the black
// plate, out-of-gamut Lab pairs, 16-bit detail or linear HDR headroom.
import { check, dimensions, surface } from './surface.js'
import { separatedMode, processCodec, devicePlanes, attachProcess } from './process-pixels.js'
import { layerFrame, processImage } from './component-edit.js'
import { maxSample, sampleType } from './channel-bytes.js'
import { pixelsToCanvas } from './field-pixels.js'
import { decodeLinear, attachData } from './precision.js'
import { makeBlend, processBlend, clamp01, noise } from './blend.js'

export { canSamplePaint as nativePaint } from './paint-color.js'

export function devicePaint(doc, layer, box, mode, locked, seed, strokeFrames) {
  check(!locked || mode !== 'clear', '透明像素已锁定')
  const { left, top, width, height } = box
  dimensions(width, height)
  const { depth } = doc,
    max = maxSample(depth),
    Type = sampleType(depth)
  const ink = separatedMode(doc) && processCodec(doc)
  const hdr = depth === 32
  // A live preview and the final stroke read the exact same immutable
  // canvas. Reuse the input bytes once, never the blended preview pixels.
  const cache = depth === 8 && doc.mode === 'RGB' && strokeFrames instanceof WeakMap
  const src = layer.canvas && ((cache && strokeFrames.get(layer.canvas)) || layerFrame(layer, depth))
  if (src && cache) strokeFrames.set(layer.canvas, src)
  const dx = layer.left - left,
    dy = layer.top - top
  // Clone every plane even on an exact size match. Sources may be shared
  // with a history snapshot or by a duplicate of this layer.
  function copy(values, count) {
    const result = new Type(width * height * count)
    if (!values) return result
    const stride = src.width * count
    if (src.width === width) result.set(values, dy * stride)
    else
      for (let y = 0; y < src.height; y++)
        result.set(values.subarray(y * stride, (y + 1) * stride), ((dy + y) * width + dx) * count)
    return result
  }
  const data = copy(src?.data, 4)
  const original = ink && src && devicePlanes(doc, layer, src)
  const planes = ink && Array.from({ length: ink.lab ? 3 : 4 }, (_, i) => copy(original?.[i], 1))
  // The field accumulates coverage for the whole stroke. Always replay a
  // dirty preview tile over the unpainted source, never the last preview.
  function restore({ x, y, w, h }) {
    for (let v = y; v < y + h; v++) {
      const row = (v - top) * width + x - left
      data.fill(0, row * 4, (row + w) * 4)
      if (planes) for (const plane of planes) plane.fill(0, row, row + w)
      if (!src || v < layer.top || v >= layer.top + src.height) continue
      const start = Math.max(x, layer.left),
        end = Math.min(x + w, layer.left + src.width)
      if (start >= end) continue
      const from = (v - layer.top) * src.width + start - layer.left,
        n = end - start,
        to = row + start - x
      data.set(src.data.subarray(from * 4, (from + n) * 4), to * 4)
      if (planes)
        for (let i = 0; i < planes.length; i++) planes[i].set(original[i].subarray(from, from + n), to)
    }
  }
  function preview() {
    // renderRegion reads straight samples and attached device planes.
    // Skip decoding and redrawing the entire monitor image on each dab.
    const canvas = attachData(surface(width, height), { data, width, height })
    if (planes) attachProcess(canvas, planes, depth)
    return canvas
  }
  const blend = (ink ? processBlend : makeBlend)(mode, 1, true, depth)
  const tmp = [],
    converted = []
  const code = hdr ? (v) => v : (v) => Math.round(clamp01(v) * max)
  const gray = doc.mode === 'Grayscale'
  // Components are normalized. K' is present only for a native CMYK or
  // Lab source. Pattern samples and brush colors arrive in display RGB.
  function write(x, y, r, g, b, t, k) {
    if (!(t > 0)) return
    const j = (y - top) * width + x - left,
      i = j * 4
    const old = data[i + 3] / max
    if (locked && !old) return
    if (mode === 'clear') {
      data[i + 3] = code(old * (1 - t))
      return
    }
    if (mode === 'behind' && (locked || old === 1)) return
    if (mode === 'dissolve') {
      if (noise(x, y, seed) >= t) return
      t = 1
    }
    if (ink && k == null) {
      ink.encode(r, g, b, converted)
      r = 1 - converted[0]
      g = 1 - converted[1]
      b = 1 - converted[2]
      k = 1 - converted[3]
    } else if (hdr) {
      r = decodeLinear(r)
      g = decodeLinear(g)
      b = decodeLinear(b)
    }
    if (gray && (r !== g || r !== b)) r = g = b = 0.299 * r + 0.587 * g + 0.114 * b
    const a = (ink ? planes[0][j] : data[i]) / max
    const c = (ink ? planes[1][j] : data[i + 1]) / max
    const e = (ink ? planes[2][j] : data[i + 2]) / max
    const black = planes[3] ? planes[3][j] / max : 1
    if (blend && old) {
      blend(tmp, a, c, e, r, g, b, 1, black, k)
      const amount = locked ? 1 : old
      r += amount * (tmp[0] - r)
      g += amount * (tmp[1] - g)
      b += amount * (tmp[2] - b)
      if (planes[3]) k += amount * (tmp[3] - k)
    }
    const alpha = t + old * (1 - t)
    const w = locked ? t : mode === 'behind' ? (t * (1 - old)) / alpha : t / alpha
    const prior = 1 - w
    if (ink) {
      planes[0][j] = code(a * prior + r * w)
      planes[1][j] = code(c * prior + g * w)
      planes[2][j] = code(e * prior + b * w)
      if (planes[3]) planes[3][j] = code(black * prior + k * w)
    } else {
      data[i] = code(a * prior + r * w)
      data[i + 1] = code(c * prior + g * w)
      data[i + 2] = code(e * prior + b * w)
    }
    if (!locked) data[i + 3] = code(alpha)
  }
  function finish() {
    const p = { width, height, data }
    return ink ? processImage(doc, p, planes, data) : pixelsToCanvas(p)
  }
  return { write, finish, preview, restore }
}
