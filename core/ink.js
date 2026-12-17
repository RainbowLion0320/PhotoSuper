import { check } from './surface.js'
import { makeBlend, noise } from './blend.js'
import { selectionWeight } from './selection-mask.js'
import { paintModes } from './brush-settings.js'
import { brushField } from './brush-field.js'
import { parseHex } from './colors.js'

export function inkRGB(hex) {
  const c = parseHex(hex || '#000000')
  return [c.r, c.g, c.b]
}
// Straight source components in 0..255. Coverage already includes mask,
// opacity and flow. The overlap is blended separately from transparent areas.
export function pixelWriter(mode = 'normal', locked = false, seed = 0) {
  check(paintModes.includes(mode), '未知绘画混合模式')
  const blend = makeBlend(mode),
    tmp = [0, 0, 0]
  check(!locked || mode !== 'clear', '透明像素已锁定')
  return (a, i, r, g, b, t, x, y) => {
    if (!(t > 0)) return
    const old = a[i + 3] / 255
    if (locked && !old) return
    if (mode === 'clear') {
      a[i + 3] *= 1 - t
      if (!a[i + 3]) a[i] = a[i + 1] = a[i + 2] = 0
      return
    }
    if (mode === 'dissolve') {
      if (noise(x, y, seed) >= t) return
      t = 1
    }
    if (mode === 'behind' && (locked || old === 1)) return
    if (blend && old) {
      blend(tmp, a[i] / 255, a[i + 1] / 255, a[i + 2] / 255, r / 255, g / 255, b / 255)
      const amount = locked ? 1 : old
      r += amount * (tmp[0] * 255 - r)
      g += amount * (tmp[1] * 255 - g)
      b += amount * (tmp[2] * 255 - b)
    }
    const alpha = t + old * (1 - t)
    const w = locked ? t : mode === 'behind' ? (t * (1 - old)) / alpha : t / alpha
    a[i] += (r - a[i]) * w
    a[i + 1] += (g - a[i + 1]) * w
    a[i + 2] += (b - a[i + 2]) * w
    if (!locked) a[i + 3] = alpha * 255
  }
}
export function inkStroke(doc, o, preserveAlpha = false, hooks = {}) {
  const field = brushField(doc, o, hooks)
  const mode = o.erase ? 'clear' : field.b.blendMode
  const writer = pixelWriter(mode, preserveAlpha, field.b.seed)
  const base = inkRGB(o.color)
  function draw(ctx, left = 0, top = 0, preview = false) {
    const selection = o.selection
    for (const tile of field.map.values()) {
      if (!tile.dirty) continue
      const { x, y, w, h, opacity, rgb } = tile
      const image = tile.image || ctx.getImageData(x - left, y - top, w, h)
      const a = image.data
      if (preview) {
        if (tile.original) a.set(tile.original)
        else {
          tile.original = a.slice()
          tile.image = image
        }
      }
      for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
          const q = v * w + u
          let t = opacity[q]
          if (!t) continue
          const xx = x + u,
            yy = y + v
          if (selection) t *= selectionWeight(selection, xx, yy) / 255
          if (!t) continue
          const i = q * 4
          if (hooks.apply) hooks.apply(a, i, xx, yy, t, writer)
          else if (rgb) writer(a, i, rgb[q * 3], rgb[q * 3 + 1], rgb[q * 3 + 2], t, xx, yy)
          else writer(a, i, base[0], base[1], base[2], t, xx, yy)
        }
      ctx.putImageData(image, x - left, y - top)
      tile.dirty = false
    }
  }
  return {
    ...field,
    draw,
    paint(ctx, left = 0, top = 0) {
      field.run()
      hooks.complete?.(field)
      draw(ctx, left, top)
    },
  }
}
