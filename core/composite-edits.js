// A real merged image can contain pixels that cannot be regenerated from
// layer data (missing typefaces, native noise, third-party filters). Keep
// it authoritative outside the conservative bounds of local layer edits.
// A truthy scalar recompose always requests a full rebuild, e.g. geometry
// changes, a different layer stack, or an explicit comparison preview.
import { boxFor, intersection } from './planes.js'
import { straightSamples, rowReader, maskExtent } from './mask-bounds.js'
import { hasStyles } from './styles.js'

const paints = new Set(['stroke', 'fill', 'gradient', 'clear', 'retouch', 'filter', 'pixelFilter'])
const bounded = new Set([
  ...paints, 'move', 'set', 'maskOptions', 'maskFromSelection', 'invertMask', 'maskStroke',
  'editText', 'gradientLayer', 'patternLayer', 'editShape', 'editAdjustment', 'smartTransform', 'transform',
])
const limit = 2048

function extent(canvas, left = 0, top = 0) {
  const x = Math.floor(left), y = Math.floor(top)
  return boxFor(x, y, Math.ceil(left + canvas.width) - x, Math.ceil(top + canvas.height) - y)
}

// Compare the actual straight samples, not a presumed brush radius. Bounds
// include pressure, scatter, feathering, selection antialiasing and filters.
function pixelChanges(a, b) {
  const c = a.canvas, d = b.canvas
  if (!c || !d || a.left !== b.left || a.top !== b.top ||
      c.width !== d.width || c.height !== d.height ||
      !Number.isInteger(a.left) || !Number.isInteger(a.top) ||
      c.width * c.height > 16777216) return
  if (c === d) return []
  if ((straightSamples(c)?.BYTES_PER_ELEMENT ?? 1) !== (straightSamples(d)?.BYTES_PER_ELEMENT ?? 1)) return
  const prev = rowReader(c), next = rowReader(d)
  const result = []
  const { width, height } = c
  const rows = Math.max(1, Math.floor(262144 / width))
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y)
    const p = prev(y, h), q = next(y, h)
    for (let j = 0; j < h; j++) {
      const start = j * width * 4, end = start + width * 4
      let i = start
      while (i < end && p[i] === q[i]) i++
      if (i === end) continue
      let k = end - 1
      while (k > i && p[k] === q[k]) k--
      const left = (i - start) >> 2, right = (k - start) >> 2
      const x0 = left + a.left, y0 = j + y + a.top, w = right + 1 - left
      const last = result.at(-1)
      if (last && last.y + last.h === y0 && last.x === x0 && last.w === w) last.h++
      else result.push(boxFor(x0, y0, w, 1))
      if (result.length > limit) return
    }
  }
  return result
}

function layerExtent(l, page) {
  if (l.hidden || !l.opacity) return null
  let r = page
  if (l.canvas && !l.forceVector && !l.adjustment && (!l.vectorFill ||
      (l.vectorMask && !l.mask?.vectorMaskFeather && (l.mask?.vectorMaskDensity ?? 1) === 1)))
    r = intersection(page, extent(l.canvas, l.left, l.top))
  const m = l.mask
  if (r && m && !m.disabled && !m.fromVectorData && !m.positionRelativeToLayer &&
      !l.realMask && !m.userMaskFeather && (m.userMaskDensity ?? 1) === 1 &&
      m.canvas && m.defaultColor === 0) {
    const box = m.canvas.width*m.canvas.height>16777216?extent(m.canvas):maskExtent(m.canvas)
    r = box && intersection(r, extent({ width: box.w, height: box.h },
      box.x + (m.left || 0), box.y + (m.top || 0)))
  }
  return r
}
// Group effects can spread a one-pixel change beyond the pixel's bounds.
// Also decline clipping chains, knockout and non-local structural edits.
function target(rows, id) {
  for (const [i, l] of rows.entries()) {
    if (l.knockout || l.knockoutDepth || hasStyles(l.effects) ||
        l.clipping || rows[i + 1]?.clipping || l.artboard) continue
    if (l.id === id && !l.children) return l
    if (l.children) {
      const found = target(l.children, id)
      if (found) return found
    }
  }
}
export function noteCompositeEdit(old, next, op) {
  if (next.recompose !== true || (old.recompose && !old.recompose.areas) ||
      !old.original || !old.composite || old.composite !== next.composite ||
      old.baseCount !== next.baseCount || old.width !== next.width || old.height !== next.height ||
      old.mode !== next.mode || old.depth !== next.depth || old.fixedChannels || old.flattened ||
      old.missingLayers || old.versionInfo?.hasRealMergedData === false ||
      old.compositeMap || !bounded.has(op.op) || op.id == null || op.ids || op.clipping != null ||
      old.layers.length !== next.layers.length || old.layers.some((l, i) => next.layers[i].id !== l.id) ||
      next.layers[next.baseCount]?.clipping) return
  const a = target(old.layers.slice(0, old.baseCount), op.id)
  const b = target(next.layers.slice(0, next.baseCount), op.id)
  if (!a || !b || a.source == null || a.source !== b.source) return
  const page = extent(old)
  let add = paints.has(op.op) && a.type === 'pixel' ? pixelChanges(a, b) : null
  if (!add) add = [layerExtent(a, page), layerExtent(b, page)]
  if (op.op === 'editText' && old.textBlendRefresh) {
    // Only revisit verified stale text caches. Leave the merged pixels of
    // unrelated filters, masks and other unrenderable content untouched.
    for (const id of old.textBlendRefresh) {
      if (id === op.id) continue
      const layer = target(next.layers, id)
      if (layer?.text && layer.source != null) add.push(layerExtent(layer, page))
    }
  }
  const areas = old.recompose?.areas?.slice() || []
  for (const rect of add) {
    const area = rect && intersection(page, rect)
    if (!area) continue
    if (area.w === page.w && area.h === page.h) return
    if (areas.some((r) => r.x <= area.x && r.y <= area.y &&
        r.x + r.w >= area.x + area.w && r.y + r.h >= area.y + area.h)) continue
    areas.push(area)
    if (areas.length > limit) return
  }
  next.recompose = { areas }
}
