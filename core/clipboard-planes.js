// Scalar mask and channel transfers never send the plane through a color
// transfer curve. Only the image representation for outside apps is RGB.
import { check } from './surface.js'
import { userMask } from './user-mask.js'
import { componentInput } from './component-edit.js'
import { plateSamples } from './channels.js'
import { maxSample } from './channel-bytes.js'
import { filterCoverage } from './filter-resources.js'
import { selectionWeight } from './selection-mask.js'
import { nativeData, maskView, normalizedOutput } from './precision.js'
import { readFrame, writeFrame } from './smart-filter.js'

function maskSampler(m) {
  check(m?.canvas, '请选择带像素蒙版的图层')
  const { width, height } = m.canvas
  const a = nativeData(m.canvas)?.data || m.canvas.getContext('2d').getImageData(0, 0, width, height).data
  const factor = a instanceof Float32Array ? 1 : a instanceof Uint16Array ? 65535 : 255
  return (x, y) => {
    x -= m.left || 0
    y -= m.top || 0
    return x >= 0 && y >= 0 && x < width && y < height
      ? a[4 * (y * width + x)] / factor
      : (m.defaultColor || 0) / 255
  }
}
export function copyPlane(d, l, o, s) {
  const { x, y, width: w, height: h } = s,
    b = { x, y, w, h }
  let sample
  if (o.target === 'mask') sample = maskSampler(userMask(l))
  else if (o.target === 'filterMask') {
    check(l?.placedLayer?.filter, '请选择带智能滤镜的图层')
    const a = filterCoverage(l.filterPixels, b, l.placedLayer.filter.maskExtendWithWhite === false ? 0 : 1)
    sample = (x, y, i) => a[i]
  } else {
    check(o.target === 'channel' || o.target === 'component', '拷贝来源无效')
    const a = o.target === 'component' ? componentInput(d, l, o).values : plateSamples(d, o.index),
      max = maxSample(d.depth)
    sample = (x, y) => a[y * d.width + x] / max
  }
  const pixels = new Float32Array(w * h * 4),
    scalars = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const gray = sample(x + (i % w), y + Math.floor(i / w), i)
    scalars[i] = gray
    pixels[4 * i] = pixels[4 * i + 1] = pixels[4 * i + 2] = gray
    pixels[4 * i + 3] = s.mask ? s.mask[i] / 255 : 1
  }
  return { ...writeFrame(pixels, b, d.depth), scalars }
}
function pasteChannel(d, o, pixels, left, top, write) {
  const { width: w, height: h } = pixels.canvas
  const src = readFrame(pixels, { x: pixels.left || 0, y: pixels.top || 0, w, h })
  const s = d.selection
  let touched = false
  for (let y = Math.max(0, top); y < Math.min(d.height, top + h); y++)
    for (let x = Math.max(0, left); x < Math.min(d.width, left + w); x++) {
      const i = (y - top) * w + x - left,
        k = i * 4
      const weight = s ? selectionWeight(s, x, y) / 255 : 1
      const a = src[k + 3] * (o.mode === 'outside' ? 1 - weight : weight)
      if (a <= 0) continue
      const v = pixels.scalars?.[i] ?? 0.299 * src[k] + 0.587 * src[k + 1] + 0.114 * src[k + 2]
      write(
        x,
        y,
        o.target === 'component' && d.depth === 32 && pixels.scalars ? v : Math.max(0, Math.min(1, v)),
        a,
      )
      touched = true
    }
  check(touched, '粘贴内容没有覆盖目标通道或选区')
}
export function channelPaste(d, l, o, pixels, left, top) {
  const common = { id: o.id, canvas: o.canvas, action: 'fill', index: o.index, selection: d.selection }
  if (o.target === 'mask') {
    const sample = maskSampler(userMask(l))
    return {
      ...common,
      op: 'maskStroke',
      paintArea(g, px, py) {
        const { width, height } = g.canvas
        const max = maxSample(d.depth)
        const image =
          d.depth > 8 ? normalizedOutput(width, height, d.depth) : g.getImageData(0, 0, width, height)
        const a = image.data
        if (d.depth > 8)
          for (let j = 0; j < width * height; j++) {
            const v = sample((j % width) + px, Math.floor(j / width) + py) * max
            a[4 * j] = a[4 * j + 1] = a[4 * j + 2] = d.depth === 32 ? v : Math.round(v)
            a[4 * j + 3] = max
          }
        pasteChannel(d, o, pixels, left, top, (x, y, v, t) => {
          const k = 4 * ((y - py) * width + x - px)
          const value = a[k] * (1 - t) + v * max * t
          a[k] = a[k + 1] = a[k + 2] = d.depth === 32 ? value : Math.round(value)
        })
        if (d.depth > 8) maskView(image, g.canvas)
        else g.putImageData(image, 0, 0)
      },
    }
  }
  check(o.target === 'channel' || o.target === 'filterMask' || o.target === 'component', '粘贴目标无效')
  return {
    ...common,
    op: o.target,
    paintArea(before, { width, depth }, px = 0, py = 0) {
      const values = before.slice(),
        max = maxSample(depth)
      pasteChannel(d, o, pixels, left, top, (x, y, v, a) => {
        const k = (y - py) * width + x - px
        const n = before[k] * (1 - a) + v * max * a
        values[k] = depth === 32 ? n : Math.round(n)
      })
      return values
    },
  }
}
