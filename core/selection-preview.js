import { number, check, surface } from './surface.js'
import { parseHex } from './colors.js'
import { coverageBytes } from './selection-mask.js'

export const selectionViews = ['overlay', 'mask', 'cutout', 'black', 'white', 'original']
export function selectionOverlay(doc, selection, { color = '#ff3030', opacity = 0.55, invert = false } = {}) {
  const { width, height } = doc,
    canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  const { r, g, b } = parseHex(color)
  number(opacity, 0, 1)
  const rows = Math.max(1, Math.floor(524288 / width))
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y),
      p = ctx.createImageData(width, h)
    const mask = coverageBytes(selection, { y, width, height: h })
    for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
      p.data[j] = r
      p.data[j + 1] = g
      p.data[j + 2] = b
      p.data[j + 3] = opacity * (invert ? mask[i] : 255 - mask[i])
    }
    ctx.putImageData(p, 0, y)
  }
  return canvas
}
export function selectionPreview(source, selection, view = 'overlay', opacity = 0.55) {
  check(selectionViews.includes(view), '没有此选区预览模式')
  const { width, height } = source,
    canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  if (view !== 'mask') ctx.drawImage(source, 0, 0)
  if (view === 'original') return canvas
  if (view === 'overlay') {
    ctx.drawImage(selectionOverlay(source, selection, { opacity }), 0, 0)
    return canvas
  }
  const rows = Math.max(1, Math.floor(524288 / width))
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y),
      mask = coverageBytes(selection, { y, width, height: h })
    const p = view === 'mask' ? ctx.createImageData(width, h) : ctx.getImageData(0, y, width, h)
    for (let j = 0, i = 0; j < mask.length; j++, i += 4) {
      if (view === 'mask') {
        p.data[i] = p.data[i + 1] = p.data[i + 2] = mask[j]
        p.data[i + 3] = 255
      } else p.data[i + 3] *= mask[j] / 255
    }
    ctx.putImageData(p, 0, y)
  }
  if (view === 'black' || view === 'white') {
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = view
    ctx.globalAlpha = opacity
    ctx.fillRect(0, 0, width, height)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
  return canvas
}
