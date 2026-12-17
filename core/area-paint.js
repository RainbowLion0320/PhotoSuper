import { check, number, color } from './surface.js'
import {
  modifySelection,
  selectionWeight,
  coverageBytes,
  packedSelection,
  combineSelection,
} from './selection-mask.js'
import { selectionFromPlane } from './selection-shape.js'
import { sampleSource, magicWand } from './selection-color.js'
import { pixelWriter, inkRGB } from './ink.js'
import { paintModes } from './brush-settings.js'
import { patternSampler } from './paint-samples.js'
import { rasterGradient } from './gradient-tool.js'
import { gradientPixels } from './fills.js'
import { nativeData, normalizedOutput, maskView } from './precision.js'
import { userMask } from './user-mask.js'
import { maxSample, sampleType } from './channel-bytes.js'
import { makeBlend, clamp01, noise } from './blend.js'
import { paintSwatch } from './paint-color.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { devicePaint, nativePaint } from './paint-device.js'

export const areaOps = ['bucket', 'fill', 'strokeSelection', 'gradient']
export const areaTargets = ['pixels', 'mask', 'channel', 'filterMask', 'component']
const whole = (d) => ({ x: 0, y: 0, width: d.width, height: d.height })
// A neutral 50% stop must remain exactly 0.5 on every mask route.
const grayValue = (r, g, b) => (r === g && g === b ? r : 0.299 * r + 0.587 * g + 0.114 * b)
export function selectionRim(d, s, width, position = 'center') {
  check(s, '请先建立选区')
  number(width, 1, 1000, true)
  check(['inside', 'center', 'outside'].includes(position), '未知的描边位置')
  const inner = position === 'inside' ? width : position === 'outside' ? 0 : Math.ceil(width / 2)
  const outer = width - inner
  const a = outer ? modifySelection(d, s, 'expand', outer) : s
  const b = inner ? modifySelection(d, s, 'contract', inner, true) : s
  if (!b) return a
  const mask = coverageBytes(a, a)
  const minus = coverageBytes(b, a)
  for (let i = 0; i < mask.length; i++) mask[i] -= minus[i]
  return packedSelection(d, { ...a, mask })
}
function grayImage(d, p, stride, left, top, depth) {
  const { width, height } = d
  const data = new Uint8ClampedArray(width * height * 4),
    k = 255 / maxSample(depth)
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      data[i] = data[i + 1] = data[i + 2] = p[(y - top) * stride + x - left] * k
      data[i + 3] = 255
    }
  return { width, height, data }
}
function brushPlan(d, l, o, image) {
  const { width, height } = d
  const mode = o.blendMode ?? 'normal'
  const opacity = number(o.opacity ?? 1, 0, 1)
  const gray = o.target && o.target !== 'pixels'
  const ink = !gray && separatedMode(d) && processCodec(d)
  if (o.color != null && typeof o.color !== 'string' && (gray || o.patternId != null))
    throw Error('通道、蒙版和图案前景色请使用 #rrggbb')
  check(paintModes.includes(mode), '不支持的绘画混合模式')
  let s = o.selection && packedSelection(d, o.selection)
  if (o.selection) check(s, '选区位于画布外')
  if (o.op === 'strokeSelection') {
    if (!s && !gray) {
      const c = sampleSource(d, l, false)
      const plane = new Uint8ClampedArray(width * height)
      for (let i = 0; i < plane.length; i++) plane[i] = c.data[i * 4 + 3]
      s = selectionFromPlane(d, plane, 255)
    }
    s = selectionRim(d, s, o.width, o.position)
    check(s, '描边位于画布外')
  } else if (o.op === 'bucket') {
    check(!s || selectionWeight(s, o.x, o.y), '取样点位于选区外')
    const area = magicWand(
      d,
      l,
      { ...o, boundary: s },
      gray || o.colorMatch === 'display' ? image : undefined,
    )
    s = s ? combineSelection(d, s, area, 'intersect') : area
    check(s, '没有可填充的像素')
  }
  s ??= whole(d)
  const gradient = o.op === 'gradient' ? rasterGradient(d, o) : null
  const pattern = o.patternId != null ? patternSampler(d, o) : null
  const solid =
    gradient || pattern || mode === 'clear'
      ? null
      : !gray && nativePaint(d)
        ? paintSwatch(d, o.color).base
        : inkRGB(color(o.color)).map((v) => v / 255)
  const seed = number(o.seed ?? 0, 0, 2147483647, true)
  const rows = Math.min(s.height, Math.max(1, Math.floor(262144 / s.width)))
  const bounds = { x: 0, y: 0, w: width, h: height }
  function draw(start, write, end) {
    const c = [0, 0, 0, 1]
    for (let y = s.y; y < s.y + s.height; y += rows) {
      const tile = { x: s.x, y, w: s.width, h: Math.min(rows, s.y + s.height - y), ink }
      const rgba = gradient && gradientPixels(gradient, tile, bounds, gray ? undefined : d)
      start(tile)
      let j = 0
      for (let v = y; v < y + tile.h; v++) {
        let i = (v - s.y) * s.width
        for (let x = s.x; x < s.x + s.width; x++, i++, j += 4) {
          const alpha = opacity * (s.mask ? s.mask[i] / 255 : 1)
          if (!alpha) continue
          if (gradient)
            write(x, v, j, rgba[j], rgba[j + 1], rgba[j + 2], alpha * rgba[j + 3], rgba.black?.[j / 4])
          else if (pattern) {
            pattern(x, v, c)
            write(x, v, j, c[0] / 255, c[1] / 255, c[2] / 255, alpha * c[3])
          } else if (solid) write(x, v, j, solid[0], solid[1], solid[2], alpha, solid[3])
          else write(x, v, j, 0, 0, 0, alpha)
        }
      }
      end(tile)
    }
  }
  return { draw, mode, seed, gray }
}
function paintNativeMask(d, l, o, g, left, top) {
  const m = userMask(l),
    { width, height } = g.canvas,
    depth = d.depth
  const plane = new (sampleType(depth))(width * height)
  const max = maxSample(depth)
  plane.fill(((m.defaultColor || 0) * max) / 255)
  const raw = nativeData(m.canvas)
  const w = m.canvas.width,
    h = m.canvas.height
  const mask = raw?.data || m.canvas.getContext('2d').getImageData(0, 0, w, h).data
  const offset = ((m.top || 0) - top) * width + ((m.left || 0) - left)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0, j = offset + y * width; x < w; x++, j++, i += 4)
      plane[j] = raw ? mask[i] : (mask[i] * max) / 255
  }
  const samples = paintGray(d, l, o, plane, { width, height, depth }, left, top)
  const view = normalizedOutput(width, height, depth)
  for (let i = 0, j = 0; i < samples.length; i++, j += 4) {
    view.data[j] = view.data[j + 1] = view.data[j + 2] = samples[i]
    view.data[j + 3] = max
  }
  maskView(view, g.canvas)
}
function paintCanvas(d, l, o, g, left, top, preserve) {
  if (o.target === 'mask' && d.depth > 8) return paintNativeMask(d, l, o, g, left, top)
  const { draw, mode, seed, gray } = brushPlan(d, l, o, () => g.getImageData(-left, -top, d.width, d.height))
  const clearing = gray && mode === 'clear'
  const write = pixelWriter(clearing ? 'normal' : mode, preserve || !!o.preserveAlpha || !!gray, seed)
  let image
  draw(
    (b) => {
      image = g.getImageData(b.x - left, b.y - top, b.w, b.h)
    },
    (x, y, i, r, g, b, a) => {
      if (gray) r = g = b = clearing ? 0 : grayValue(r, g, b)
      write(image.data, i, r * 255, g * 255, b * 255, a, x, y)
    },
    (b) => g.putImageData(image, b.x - left, b.y - top),
  )
}
function paintGray(d, l, o, plane, layout, left = 0, top = 0) {
  const { width, depth } = layout
  const values = plane.slice()
  const max = maxSample(depth)
  const { draw, mode, seed } = brushPlan(d, l, o, () =>
    o.colorMatch === 'display' || d.fixedChannels
      ? grayImage(d, plane, width, left, top, depth)
      : { plane, width, height: layout.height ?? plane.length / width, depth, left, top },
  )
  const blend = makeBlend(mode),
    temp = [0, 0, 0]
  draw(
    () => {},
    (x, y, j, r, g, b, a) => {
      if (a <= 0 || mode === 'behind') return
      if (mode === 'dissolve') {
        if (noise(x, y, seed) >= a) return
        a = 1
      }
      const i = (y - top) * width + x - left
      const old = plane[i] / max
      let base = mode === 'clear' ? 0 : grayValue(r, g, b)
      if (blend) {
        blend(temp, old, old, old, base, base, base)
        base = temp[0]
      }
      const v = clamp01(old + (base - old) * a) * max
      values[i] = depth === 32 ? v : Math.round(v)
    },
    () => {},
  )
  return values
}
function paintDeviceArea(d, l, o, box, preserve) {
  const { draw, mode, seed } = brushPlan(d, l, o)
  const target = devicePaint(d, l, box, mode, preserve || !!o.preserveAlpha, seed)
  draw(
    () => {},
    (x, y, i, r, g, b, a, k) => target.write(x, y, r, g, b, a, k),
    () => {},
  )
  return target.finish()
}
// Normalize the logical target once. Each branch then follows the existing
// channel, paired user mask, filter mask or pixel write-back path.
export function areaCommand(d, l, o) {
  check(areaTargets.includes(o.target ?? 'pixels'), '未知的填充目标')
  for (const k of ['merged', 'preserveAlpha', 'antialias', 'contiguous'])
    if (o[k] != null) check(typeof o[k] === 'boolean', k + ' 应为布尔值')
  const opts = { id: l.id, selection: o.selection }
  if (o.target === 'channel' || o.target === 'filterMask' || o.target === 'component')
    return {
      ...opts,
      canvas: o.canvas,
      op: o.target,
      action: 'fill',
      index: o.index,
      paintArea: (plane, layout, left, top) => paintGray(d, l, o, plane, layout, left, top),
    }
  if (o.target !== 'mask' && nativePaint(d))
    return { ...opts, op: 'fill', paintPixels: (box, preserve) => paintDeviceArea(d, l, o, box, preserve) }
  return {
    ...opts,
    op: o.target === 'mask' ? 'maskStroke' : 'fill',
    paintArea: (...args) => paintCanvas(d, l, o, ...args),
  }
}
