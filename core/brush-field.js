import { check } from './surface.js'
import { clamp01, noise } from './blend.js'
import { tipPixels } from './brush-settings.js'
import { dabStream } from './brush-dabs.js'

const tileSize = 128
function sample(t, u, v) {
  if (Math.abs(u) >= 1 || Math.abs(v) >= 1) return 0
  const { width: w, height: h, alpha: a } = t
  const x = clamp01((u + 1) / 2) * w - 0.5,
    y = clamp01((v + 1) / 2) * h - 0.5
  const x0 = Math.max(0, Math.floor(x)),
    x1 = Math.min(w - 1, x0 + 1),
    y0 = Math.max(0, Math.floor(y)),
    y1 = Math.min(h - 1, y0 + 1)
  const k = Math.max(x - x0, 0),
    m = Math.max(y - y0, 0)
  return (
    ((a[y0 * w + x0] * (1 - k) + a[y0 * w + x1] * k) * (1 - m) +
      (a[y1 * w + x0] * (1 - k) + a[y1 * w + x1] * k) * m) /
    255
  )
}
function falloff(r, h) {
  if (r <= h) return 1
  if (r >= 1) return 0
  const t = (r - h) / (1 - h)
  return (1 - t) * (1 - t) * (1 + 2 * t)
}
function grainAt(texture, x, y, z, seed) {
  const xx = Math.floor(x / z),
    yy = Math.floor(y / z)
  if (!texture) return noise(xx, yy, seed)
  return texture.alpha[(yy % texture.height) * texture.width + (xx % texture.width)] / 255
}
// Sparse coverage tiles let a small stroke on a large document use just
// the touched region. Accumulate flow per dab, cap opacity per gesture.
export function brushField(doc, o, hooks = {}) {
  const stream = dabStream(doc, o, stamp),
    { b } = stream
  const tip = b.shape === 'sampled' ? tipPixels(b.tip) : null
  const texture = b.grain ? tipPixels(b.texture) : null
  const dynamic = !!(
    b.hueJitter ||
    b.colorJitter ||
    b.brightnessJitter ||
    b.saturationJitter ||
    hooks.prepare ||
    hooks.sample
  )
  const pencil = b.shape === 'pencil',
    aa = b.antiAlias && !pencil
  const map = new Map()
  let work = 0
  function get(x, y) {
    const id = y * doc.width + x
    let t = map.get(id)
    if (!t) {
      const w = Math.min(tileSize, doc.width - x),
        h = Math.min(tileSize, doc.height - y)
      t = {
        x,
        y,
        w,
        h,
        opacity: new Float32Array(w * h),
        rgb: dynamic ? new Uint8ClampedArray(w * h * 3) : null,
      }
      map.set(id, t)
    }
    return t
  }
  function stamp(d) {
    hooks.transform?.(d)
    const size = pencil ? Math.max(1, Math.round(d.diameter)) : d.diameter
    const x0 = pencil ? Math.floor(d.x) + 0.5 * (size % 2) : d.x,
      y0 = pencil ? Math.floor(d.y) + 0.5 * (size % 2) : d.y
    const ratio = tip ? Math.max(tip.width, tip.height) : 1
    const rx = Math.max(0.5, 0.5 * size * (tip ? tip.width / ratio : 1)),
      ry = Math.max(0.5, 0.5 * size * d.roundness * (tip ? tip.height / ratio : 1))
    const cos = Math.cos(d.angle),
      sin = Math.sin(d.angle)
    const corner = b.shape === 'square' || tip || b.shape === 'bristle'
    const width = corner ? Math.abs(rx * cos) + Math.abs(ry * sin) : Math.hypot(rx * cos, ry * sin)
    const height = corner ? Math.abs(rx * sin) + Math.abs(ry * cos) : Math.hypot(rx * sin, ry * cos)
    const left = Math.max(0, Math.floor(x0 - width - 0.5)),
      top = Math.max(0, Math.floor(y0 - height - 0.5))
    const right = Math.min(doc.width, Math.ceil(x0 + width + 0.5)),
      bottom = Math.min(doc.height, Math.ceil(y0 + height + 0.5))
    if (right <= left || bottom <= top) return
    work += (right - left) * (bottom - top)
    check(work <= 500000000, '单笔覆盖范围过大，请增加间距、调小画笔或分次绘制')
    hooks.prepare?.(d, map)
    const ax = (b.flipX ? -1 : 1) / rx,
      ay = (!!b.flipY !== !!d.reflect ? -1 : 1) / ry
    const narrow = Math.min(rx, ry),
      soft = b.hardness < 1 && !pencil
    const alpha = d.opacity * Math.min(1, size)
    for (let ty = top - (top % tileSize); ty < bottom; ty += tileSize)
      for (let tx = left - (left % tileSize); tx < right; tx += tileSize) {
        const tile = get(tx, ty)
        const { w, opacity, rgb } = tile
        const x1 = Math.min(tx + w, right),
          y1 = Math.min(ty + tile.h, bottom)
        for (let y = Math.max(top, ty); y < y1; y++)
          for (let x = Math.max(left, tx); x < x1; x++) {
            const xx = x + 0.5 - x0,
              yy = y + 0.5 - y0
            const u = (xx * cos + yy * sin) * ax,
              v = (yy * cos - xx * sin) * ay
            const r = corner ? Math.max(Math.abs(u), Math.abs(v)) : Math.sqrt(u * u + v * v)
            if (r > 1 + 0.5 / narrow) continue
            let strength = aa ? clamp01((1 - r) * narrow + 0.5) : +(r <= 1)
            if (!strength) continue
            if (tip) strength *= sample(tip, u, v)
            else if (soft) strength *= falloff(r, b.hardness)
            if (b.shape === 'bristle') {
              const row = Math.floor((v + 1) * Math.min(72, ry))
              const length = 0.62 + 0.38 * noise(row, 0, b.seed)
              strength *= clamp01((length - Math.abs(u)) * rx) * (0.09 + 0.91 * noise(row, 1, b.seed) ** 0.45)
            }
            if (b.wetEdges) strength *= 0.35 + 0.65 * r * r
            if (b.noise) strength *= noise(x, y, b.seed + d.step)
            if (b.grain) strength *= 1 - b.grain * (1 - grainAt(texture, x, y, b.grainScale, b.seed))
            if (b.dualSize) {
              const step = b.dualSpacing * b.dualSize * 2
              const du = u - step * Math.round(u / step),
                dv = v - step * Math.round(v / step)
              strength *= falloff(Math.sqrt(du * du + dv * dv) / b.dualSize, b.dualHardness)
            }
            if (strength <= 0) continue
            let c = d.color
            if (hooks.sample) {
              c = hooks.sample(x, y, d)
              if (!c) continue
              strength *= c[3] ?? 1
            }
            const i = (y - ty) * w + x - tx,
              previous = opacity[i]
            // Antialiasing at a hard edge limits coverage. Soft textures and
            // reduced flow build up inside the stroke on subsequent passes.
            const cap = alpha * strength
            const fresh = previous + (cap - previous) * d.flow
            if (fresh <= 0) continue
            if (rgb) {
              const f = previous ? Math.min(1, (cap * d.flow) / Math.max(previous, fresh)) : 1
              const k = i * 3
              for (let j = 0; j < 3; j++) rgb[k + j] += (c[j] - rgb[k + j]) * f
            }
            if (fresh > previous) opacity[i] = fresh
            tile.dirty = true
          }
      }
  }
  function run() {
    check(Array.isArray(o.points) && o.points.length > 0 && o.points.length <= 100000, '笔迹点数无效')
    for (const point of o.points) stream.add(point)
    stream.finish()
    return result
  }
  function plane() {
    const pixels = new Uint8ClampedArray(doc.width * doc.height)
    for (const { x, y, w, h, opacity } of map.values())
      for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
          pixels[(v + y) * doc.width + u + x] = 255 * opacity[v * w + u]
        }
    return pixels
  }
  const result = { ...stream, run, plane, map }
  return result
}
