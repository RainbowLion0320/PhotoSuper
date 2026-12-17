import { check, dimensions } from './surface.js'
import { transformPixels } from './geometry-samples.js'
import { horizontal, vertical } from './variable-table.js'

// Empty clipped placeholders are common in Photoshop templates. Their PSD
// layer record has zero bounds. Use the clipping base, then the mask or page.
function placeholder(d, l) {
  function find(rows) {
    const at = rows.indexOf(l)
    if (at >= 0) {
      let i = at
      while (i > 0 && rows[i].clipping) i--
      return rows[i]
    }
    for (const row of rows)
      if (row.children) {
        const base = find(row.children)
        if (base) return base
      }
  }
  const base = l.clipping ? find(d.layers) : l
  for (const candidate of [base, l.mask, base?.mask])
    if (candidate?.canvas)
      return [candidate.left || 0, candidate.top || 0, candidate.canvas.width, candidate.canvas.height]
  return [0, 0, d.width, d.height]
}
export function targetBox(l, record, d) {
  const x = l.left || 0,
    y = l.top || 0,
    w = l.canvas?.width || 0,
    h = l.canvas?.height || 0
  if (!w || !h) return placeholder(d, l)
  if (!record) return [x, y, w, h]
  // Follow translations and independent changes of scale. When a different
  // shape is desired the user can explicitly capture a new placement frame.
  const [fx, fy, fw, fh, px, py, pw, ph] = record
  return [
    x + Math.round(((fx - px) * w) / pw),
    y + Math.round(((fy - py) * h) / ph),
    Math.max(1, Math.round((fw * w) / pw)),
    Math.max(1, Math.round((fh * h) / ph)),
  ]
}
export function placementRect(frame, canvas, binding) {
  const [x, y, w, h] = frame
  const { width: sx, height: sy } = canvas
  dimensions(sx, sy)
  const { method, align, valign, clip } = binding
  const ratio = method === 'fit' ? Math.min(w / sx, h / sy) : method === 'fill' ? Math.max(w / sx, h / sy) : 1
  const width = method === 'conform' ? w : Math.max(1, Math.round(sx * ratio))
  const height = method === 'conform' ? h : Math.max(1, Math.round(sy * ratio))
  const left = x + Math.round(((w - width) * horizontal.indexOf(align)) / 2)
  const top = y + Math.round(((h - height) * vertical.indexOf(valign)) / 2)
  const clipBounds = clip ? { left: x, top: y, right: x + w, bottom: y + h } : undefined
  return { left, top, width, height, clipBounds }
}
function leaf(s) {
  return s.replaceAll('\\', '/').split('/').at(-1).normalize('NFC')
}
export function variableFiles(template, rows) {
  const fields = [...new Set(template.bindings.filter((b) => b.type === 'pixel').map((b) => b.name))]
  return [...new Set(rows.flatMap((r) => fields.map((name) => r.values[name]).filter(Boolean)))]
}
// A template string is data, not permission to read a path. Only bind keys
// to material explicitly provided for this command. A basename match must be
// unambiguous on BOTH sides, including paths written on a different platform.
export function matchMaterial(keys, available) {
  const candidates = new Map(),
    requested = new Map()
  function index(map, name) {
    const k = leaf(name)
    map.set(k, map.has(k) ? null : name)
  }
  for (const key of keys) index(requested, key)
  for (const key of available.keys()) index(candidates, key)
  const map = new Map()
  for (const key of keys) {
    if (available.has(key)) map.set(key, available.get(key))
    else {
      const short = leaf(key),
        name = candidates.get(short)
      if (name && requested.get(short) === key) map.set(key, available.get(name))
    }
  }
  return map
}
export function replaceVariableImage(d, l, b, canvas, frame, mark) {
  check(
    l.type === 'pixel' &&
      !l.locked &&
      !l.protected?.all &&
      !l.protected?.position &&
      !l.protected?.composite &&
      !l.transparencyProtected &&
      !l.protected?.transparency,
    '请解锁像素替换图层 · ' + l.name,
  )
  const p = placementRect(frame, canvas, b)
  const m = [p.width / canvas.width, 0, p.left, 0, p.height / canvas.height, p.top, 0, 0, 1]
  const mode = p.width < canvas.width || p.height < canvas.height ? 'area' : 'bicubic'
  const placed = transformPixels({ left: 0, top: 0, canvas }, m, d.depth, mode, p.clipBounds)
  check(placed, '图片位于图框外')
  Object.assign(l, placed, { resampled: true, prePaint: undefined, sampleMap: undefined })
  mark(l, 'pixels', 'position')
  d.dirty = d.recompose = d.layersChanged = true
  const result = [placed.left, placed.top, placed.canvas.width, placed.canvas.height]
  return result.some((v, i) => v !== frame[i]) ? [...frame, ...result] : undefined
}
