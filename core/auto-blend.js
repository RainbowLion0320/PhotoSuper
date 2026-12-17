import { check } from './surface.js'
import { maskPlane, readChannel } from './planes.js'
import { topRows } from './layer-stack.js'
import { userMask, setUserMask } from './user-mask.js'
import { maskView, normalizedOutput } from './precision.js'
import { selectionMask, selectionBounds } from './selection-mask.js'
import { blendMaps } from './blend-maps.js'
import { largestRectangle } from './coverage-rect.js'

function inputs(d, o) {
  check(!d.fixedChannels, '请先转为分层颜色模式')
  check(Array.isArray(o.ids) && o.ids.length >= 2 && o.ids.length <= 64, '请选择 2 到 64 个图层')
  const rows = topRows(d, o.ids)
  check(o.ids.length === rows.length && rows.every((r) => r.list === rows[0].list), '请选择同一级的图层')
  for (const { l, list, index, parent } of rows) {
    const name = '「' + l.name + '」'
    check((l.type === 'pixel' || l.type === 'smart') && l.canvas, name + '需要像素或智能对象图层')
    check(!l.locked && !parent?.locked, name + '或其父组已锁定')
    check(!l.hidden && (l.opacity ?? 1) * (l.fillOpacity ?? 1) > 0, name + '不可见，请先显示图层')
    check(!l.clipping && !list[index + 1]?.clipping, name + '参与了剪贴，请先解除剪贴蒙版')
  }
  return rows.map((r) => r.l)
}
function target(d, l) {
  const x = Math.max(0, l.left),
    y = Math.max(0, l.top)
  const width = Math.min(d.width, l.left + l.canvas.width) - x
  const height = Math.min(d.height, l.top + l.canvas.height) - y
  check(width > 0 && height > 0, '「' + l.name + '」不在画布内，请先扩展画布或对齐')
  const Buffer = d.depth === 32 ? Float32Array : d.depth === 16 ? Uint16Array : Uint8ClampedArray
  const scale = d.depth === 32 ? 1 : d.depth === 16 ? 65535 : 255
  return { x, y, width, height, mask: new Buffer(width * height).fill(scale), scale, area: 0, visible: 0 }
}
function nativeMask(dest, depth) {
  if (depth === 8) return { ...selectionMask(dest), defaultColor: 255 }
  const pixels = normalizedOutput(dest.width, dest.height, depth)
  for (let i = 0, j = 0; i < dest.mask.length; i++, j += 4) {
    pixels.data[j] = pixels.data[j + 1] = pixels.data[j + 2] = dest.mask[i]
    pixels.data[j + 3] = dest.scale
  }
  return { ...selectionBounds(dest), canvas: maskView(pixels), defaultColor: 255 }
}
function effective(l, box) {
  const a = readChannel(l.canvas, l.left, l.top, box, 3),
    m = maskPlane(l, box)
  const opacity = (l.opacity ?? 1) * (l.fillOpacity ?? 1)
  for (let i = 0; i < a.length; i++) a[i] *= (m ? m[i] : 1) * opacity
  return a
}
function samples(n, k, hard) {
  const base = new Int32Array(n),
    end = new Int32Array(n),
    fraction = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(k - 1, ((i + 0.5) * k) / n - 0.5))
    const low = (base[i] = hard ? Math.round(v) : Math.floor(v))
    end[i] = Math.min(k - 1, low + 1)
    if (!hard) fraction[i] = v - low
  }
  return { base, end, fraction }
}
// For normal source-over, the desired contributions are NOT mask values.
// At each step choose a feasible alpha so the remaining layers can still
// cover the target. In particular the last layer must not be feathered a
// second time. This also preserves outer edges of fractional opacity.
function buildMasks(doc, layers, maps, trim) {
  const { w, h, fields, method, feather } = maps
  const width = doc.width,
    height = doc.height,
    n = layers.length
  const hard = method === 'panorama' && feather === 0
  const u = samples(width, w, hard),
    v = samples(height, h, hard)
  const out = layers.map((l) => target(doc, l))
  const coverage = trim ? new Uint8Array(width * height) : null
  const total = new Float64Array(n),
    opacity = new Float64Array(n),
    weight = new Float64Array(n)
  const rows = Math.max(1, Math.min(256, Math.floor(4000000 / n / width)))
  let shared = 0,
    area = 0
  for (let start = 0; start < height; start += rows) {
    const box = { x: 0, y: start, w: width, h: Math.min(rows, height - start) }
    const planes = layers.map((l) => effective(l, box))
    for (let y = start, i = 0; y < start + box.h; y++) {
      const a = v.base[y] * w,
        b = v.end[y] * w,
        t = v.fraction[y]
      for (let x = 0; x < width; x++, i++) {
        let sum = 0,
          alpha = 0,
          count = 0
        const p = u.base[x],
          q = u.end[x],
          s = u.fraction[x]
        for (let j = 0; j < n; j++) {
          const src = planes[j][i]
          if (src > 0) {
            const f = fields[j].weights
            const upper = f[a + p] + (f[a + q] - f[a + p]) * s
            const lower = f[b + p] + (f[b + q] - f[b + p]) * s
            weight[j] = src * Math.max(0, upper + (lower - upper) * t)
            sum += weight[j]
            alpha += src * (1 - alpha)
            count++
            out[j].area += src
          }
          opacity[j] = alpha
          total[j] = sum
        }
        if (!count) continue
        if (count > 1) shared++
        if (coverage && alpha >= 0.98) coverage[y * width + x] = 1
        area += alpha
        let goal = alpha,
          remaining = 1
        for (let j = n - 1; j >= 0; j--) {
          const src = planes[j][i]
          if (!src) continue
          const previous = j > 0 ? opacity[j - 1] : 0
          const lower = previous < 1 ? (goal - previous) / (1 - previous) : 0
          const wanted = total[j] > 0 ? goal * (weight[j] / total[j]) : Math.min(src, goal)
          const value = Math.min(src, Math.max(0, lower, wanted))
          const dest = out[j]
          const code = dest.scale === 1 ? value / src : Math.round((dest.scale * value) / src)
          dest.mask[(y - dest.y) * dest.width + x - dest.x] = code
          const masked = (src * code) / dest.scale
          dest.visible += remaining * masked
          remaining *= 1 - masked
          goal = value >= 1 ? 0 : Math.max(0, Math.min(previous, (goal - value) / (1 - value)))
        }
      }
    }
  }
  for (let j = 0; j < n; j++) check(out[j].area > 0, '「' + layers[j].name + '」没有可见像素')
  check(shared > 0, '所选图层没有重叠像素，请先自动对齐或检查蒙版')
  const crop = trim ? largestRectangle(coverage, width, height) : undefined
  check(!trim || crop, '图层没有完整覆盖区域，请关闭裁去透明边缘')
  return { out, crop, shared, area }
}
function compensate(d, layer, gains, apply) {
  if (gains.every((v) => v === 1)) return
  const common = { op: 'adjustment', above: layer.id, name: ('统一色调 · ' + layer.name).slice(0, 255) }
  const map = (g) => Array.from({ length: 256 }, (_, i) => Math.min(255, Math.round(i * g)))
  const maps =
    d.mode === 'Grayscale'
      ? { gray: map(gains[0]) }
      : { red: map(gains[0]), green: map(gains[1]), blue: map(gains[2]) }
  const id = apply(
    d,
    d.depth === 32
      ? { ...common, kind: 'exposure', settings: { exposure: 2.2 * Math.log2(gains[0]) } }
      : { ...common, kind: 'curves', maps },
  )
  apply(d, { op: 'set', id, clipping: true })
  return id
}
export function autoBlend(d, o, { locate, applyOperation, mark }, session) {
  const layers = inputs(d, o)
  const maps = blendMaps(d, layers, o)
  const { out, crop, shared, area } = buildMasks(d, layers, maps, o.trim)
  const report = { method: maps.method, shared, area, layers: [], crop }
  const selection = d.selection
  d.selection = undefined
  // applyOperation may replace the document's tree. Always reacquire the
  // record before attaching a mask and never modify the original surface.
  for (let j = 0; j < layers.length; j++) {
    const id = layers[j].id,
      f = maps.fields[j],
      dest = out[j]
    const l = locate(d, id).l
    if (l.background) {
      l.background = false
      mark(l, 'regularLayer', 'position')
    }
    const wrapped = !!userMask(l) || !!l.realMask
    const targetId = wrapped
      ? applyOperation(d, { op: 'group', ids: [id], name: ('融合 · ' + l.name).slice(0, 255) })
      : id
    const mask = nativeMask(dest, d.depth)
    setUserMask(d, locate(d, targetId).l, mask, mark)
    const adjustment = compensate(d, l, f.gains, applyOperation)
    report.layers.push({
      id,
      mask: targetId,
      adjustment,
      gains: f.gains,
      source: dest.area,
      visible: dest.visible,
    })
    dest.mask = null
  }
  d.selection = selection
  d.recompose = d.layersChanged = d.dirty = true
  if (crop) applyOperation(d, { op: 'crop', ...crop, keepSelection: true, deletePixels: false })
  if (session) session.blending = report
  return report.layers.at(-1).mask
}
