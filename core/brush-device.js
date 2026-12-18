import { brushField } from './brush-field.js'
import { hasBrush } from './brush-settings.js'
import { devicePaint } from './paint-device.js'
import { paintSwatch } from './paint-color.js'
import { selectionWeight } from './selection-mask.js'
import { stroke } from './raster.js'
import { surface } from './surface.js'

export function paintFrame(doc, l) {
  const left = Math.min(0, l.left),
    top = Math.min(0, l.top)
  const width = Math.max(doc.width, l.left + (l.canvas?.width || 0)) - left
  const height = Math.max(doc.height, l.top + (l.canvas?.height || 0)) - top
  return { left, top, width, height }
}
function dab(target, selection, base, tile) {
  const { x, y, w, h, opacity, rgb } = tile
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const p = v * w + u,
        xx = x + u,
        yy = y + v
      let t = opacity[p]
      if (!t) continue
      if (selection) t *= selectionWeight(selection, xx, yy) / 255
      if (!t) continue
      if (rgb) {
        const i = p * 3
        target.write(xx, yy, rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, t)
      } else target.write(xx, yy, base[0], base[1], base[2], t, base[3])
    }
}
// Share dynamics, spacing, pressure, scatter, masks and symmetry with
// regular strokes. Only the backing samples and blend domain differ.
export function deviceBrush(doc, l, o, locked, box = paintFrame(doc, l), strokeFrames) {
  const { base, hex } = paintSwatch(doc, o.color ?? '#000000')
  const field = brushField(doc, { ...o, color: hex })
  const { b } = field
  const target = devicePaint(doc, l, box, o.erase ? 'clear' : b.blendMode, locked, b.seed, strokeFrames)
  function draw(preview) {
    for (const tile of field.map.values()) {
      if (!tile.dirty) continue
      if (preview && tile.painted) target.restore(tile)
      dab(target, o.selection, base, tile)
      tile.dirty = false
      tile.painted = true
    }
  }
  return {
    ...field,
    box,
    preview: target.preview,
    draw,
    paint() {
      field.run()
      draw(false)
      return target.finish()
    },
  }
}
export function strokePixels(doc, l, o, box, locked, strokeFrames) {
  if (hasBrush(o)) return deviceBrush(doc, l, o, locked, box, strokeFrames).paint()
  // Legacy two-coordinate lines use the original round Canvas footprint.
  // Only coverage passes through this canvas. Color never does.
  const { base } = paintSwatch(doc, o.color ?? '#000000')
  const target = devicePaint(doc, l, box, o.erase ? 'clear' : 'normal', locked, 0)
  const ctx = surface(doc.width, doc.height).getContext('2d')
  stroke(ctx, o.points, o.size, '#ffffff')
  const rows = Math.max(1, Math.floor(262144 / doc.width))
  for (let y = 0; y < doc.height; y += rows) {
    const h = Math.min(rows, doc.height - y)
    const a = ctx.getImageData(0, y, doc.width, h).data
    for (let v = 0, i = 3; v < h; v++)
      for (let x = 0; x < doc.width; x++, i += 4) {
        if (!a[i]) continue
        const t = (a[i] / 255) * (o.selection ? selectionWeight(o.selection, x, y + v) / 255 : 1)
        target.write(x, y + v, base[0], base[1], base[2], t, base[3])
      }
  }
  return target.finish()
}
