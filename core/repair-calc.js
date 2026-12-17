import { check } from './surface.js'
import { repairField } from './healing.js'
import { packedSelection } from './selection-mask.js'
export const repairRotations = { none: 0, low: 15, medium: 45, high: 90, full: 180 }

export function calculateRepair(doc, s, o, base, source = base, sourceArea = null) {
  const action = o.action || 'fill'
  const opts = {
    ...o,
    sourceArea,
    donor: source !== base ? source : null,
    rotationRange: repairRotations[o.rotation || 'none'],
  }
  const fields = []
  if (action === 'fill' || action === 'move') fields.push(repairField(doc, s, base, opts))
  let dest = s
  if (action !== 'fill') {
    const moving = action !== 'patch'
    const dx = moving ? -o.offset[0] : o.offset[0]
    const dy = moving ? -o.offset[1] : o.offset[1]
    if (moving) {
      dest = packedSelection(doc, { ...s, x: s.x - dx, y: s.y - dy })
      check(dest, '目标已超出画布')
    }
    const clone = (xx, yy, p) => source.pixel(xx + dx, yy + dy, p)
    const colorAdapt = o.colorAdapt ?? (moving ? 0.15 : 1)
    const hole = fields[0]
    const destination = hole
      ? {
          pixel(x, y, p) {
            base.pixel(x, y, p)
            const u = x - hole.x,
              v = y - hole.y
            if (u < 0 || v < 0 || u >= hole.width || v >= hole.height) return p
            const i = v * hole.width + u,
              j = i * 4
            const t = (hole.mask[i] * hole.pixels[j + 3]) / 65025
            const alpha = t + p[3] * (1 - t)
            if (t) for (let k = 0; k < 3; k++) p[k] += ((hole.pixels[j + k] - p[k]) * t) / alpha
            p[3] = alpha
            return p
          },
        }
      : base
    const transplanted = repairField(doc, dest, destination, { ...opts, colorAdapt, moving }, clone)
    if (o.transparent) {
      // Retain local texture from the destination's high frequency residual.
      const smooth = repairField(doc, dest, base, { method: 'smooth', diffusion: o.diffusion })
      const c = [0, 0, 0, 0]
      for (let i = 0; i < transplanted.mask.length; i++) {
        if (!transplanted.mask[i]) continue
        const xx = transplanted.x + (i % transplanted.width),
          yy = transplanted.y + Math.floor(i / transplanted.width)
        base.pixel(xx, yy, c)
        for (let k = 0; k < 3; k++)
          transplanted.pixels[4 * i + k] += (c[k] - smooth.pixels[4 * i + k]) * c[3] * 0.5
      }
    }
    fields.push(transplanted)
  }
  return { fields, dest, action }
}
