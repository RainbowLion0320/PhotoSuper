// Desktop and offline foreground segmentation. GUI, AI console and CLI
// prepare a common coverage field before committing a history operation.
import { check, number, surface } from './surface.js'
import { sampleSource } from './selection-color.js'
import { rectangleSelection, packedSelection } from './selection-mask.js'
import { edgeAware } from './selection-refine.js'
import { detectionPixels } from './selection-input.js'
import { craftSelection } from './photocraft.js'

function encode(doc, image) {
  const { width, height } = doc
  const ratio = Math.min(1, 1792 / Math.max(width, height))
  const raster = surface(width, height)
  raster.getContext('2d').putImageData(image, 0, 0)
  let preview = raster
  if (ratio < 1) {
    preview = surface(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)))
    const g = preview.getContext('2d')
    g.imageSmoothingQuality = 'high'
    g.drawImage(raster, 0, 0, preview.width, preview.height)
  }
  const png = preview.toDataURL('image/png').split(',')[1]
  if (ratio < 1) preview.width = preview.height = 1
  raster.width = raster.height = 1
  return png
}
export function maskFromVision(doc, image, result) {
  const w = number(result.width, 1, 4096, true),
    h = number(result.height, 1, 4096, true)
  check(typeof result.mask === 'string' && result.mask.length < 23000000, '识别蒙版缺失')
  const text = atob(result.mask)
  check(text.length === w * h, '识别数据尺寸不符')
  const pixels = new Uint8ClampedArray(text.length)
  for (let i = 0; i < pixels.length; i++) pixels[i] = text.charCodeAt(i)
  return coverageFromMatte(doc, image, pixels, w, h)
}

// Model pixels span a complete rectangle. Replicate border samples to
// prevent a dark fringe when scaling small masks to large canvases.
function coverageFromMatte(doc, image, pixels, w, h, box, isolate) {
  const { x = 0, y = 0, width = doc.width, height = doc.height } = box || {}
  check(
    (pixels instanceof Uint8ClampedArray || pixels instanceof Uint8Array) && pixels.length === w * h,
    '识别数据尺寸不符',
  )
  const mask = new Uint8ClampedArray(width * height)
  const row = new Float32Array(w)
  let peak = 0
  for (let v = 0; v < height; v++) {
    const fy = Math.min(h - 1, Math.max(0, ((v + 0.5) * h) / height - 0.5)),
      j = Math.floor(fy)
    const a = j * w,
      b = Math.min(h - 1, j + 1) * w
    for (let c = 0; c < w; c++) row[c] = pixels[a + c] + (pixels[b + c] - pixels[a + c]) * (fy - j)
    let offset = ((v + y) * doc.width + x) * 4 + 3
    for (let u = 0; u < width; u++, offset += 4) {
      const fx = Math.min(w - 1, Math.max(0, ((u + 0.5) * w) / width - 0.5)),
        i = Math.floor(fx)
      const value = row[i] + (row[Math.min(i + 1, w - 1)] - row[i]) * (fx - i)
      mask[v * width + u] = Math.min(value, image.data[offset])
      peak = Math.max(peak, mask[v * width + u])
    }
  }
  check(peak >= 128, '没有识别到明确的主体')
  const selection = packedSelection(doc, { x, y, width, height, mask })
  const radius = Math.min(18, Math.max(isolate ? 3 : 1, Math.ceil(Math.max(width / w, height / h))))
  if (radius <= 1) return selection
  const refined = edgeAware(doc, image, selection, radius, true, box, true)
  if (!refined?.mask) return refined
  // Filtering can expand by a pixel at the edge of a transparent layer.
  const m = refined.mask
  for (let v = 0, i = 0; v < refined.height; v++) {
    let offset = ((v + refined.y) * doc.width + refined.x) * 4 + 3
    for (let u = 0; u < refined.width; u++, i++, offset += 4) {
      // In a point pick, adjacent objects can leak faint background
      // coverage into the matte. Suppress the tail without hardening
      // partially transparent highlights or ordinary dragged rectangles.
      const value = isolate && m[i] < 128 ? Math.max(0, ((m[i] - 18) * 128) / 110) : m[i]
      m[i] = Math.min(value, image.data[offset])
    }
  }
  return packedSelection(doc, refined)
}

// Convert detector boxes to whole document pixels and include context
// for the matte. Adjacent people retain a gap or meet at the midpoint
// rather than expanding both crops into their neighbour's body.
export async function locateSubjects(doc, o, layer, provider) {
  const { width, height } = doc
  const image = o.image || sampleSource(doc, layer, o.merged ?? !layer)
  check(provider?.offline, '此环境未加载离线对象检测模型')
  const request = detectionPixels(image, 'objects')
  const { objects } = await provider.offline(request)
  check(!provider.obsolete, '识别已取消')
  const threshold = number(o.threshold ?? 0.45, 0.2, 1)
  const targets = []
  for (const obj of objects) {
    if (obj.confidence < threshold || (o.kind === 'people' && obj.category !== 0)) continue
    const x = Math.max(0, Math.floor((obj.x * width) / request.width))
    const y = Math.max(0, Math.floor((obj.y * height) / request.height))
    const r = Math.min(width, Math.ceil(((obj.x + obj.width) * width) / request.width))
    const b = Math.min(height, Math.ceil(((obj.y + obj.height) * height) / request.height))
    if (r > x && b > y)
      targets.push({
        x,
        y,
        width: r - x,
        height: b - y,
        category: obj.category,
        label: obj.label,
        confidence: obj.confidence,
      })
  }
  for (const t of targets) {
    const person = t.category === 0
    const dx = Math.ceil(t.width * (person ? 0.34 : 0.13)),
      dy = Math.ceil(t.height * (person ? 0.22 : 0.13))
    let x = Math.max(0, t.x - dx),
      r = Math.min(width, t.x + t.width + dx)
    let y = Math.max(0, t.y - dy),
      b = Math.min(height, t.y + t.height + dy)
    for (const q of targets) {
      if (t === q || t.category !== q.category) continue
      if (t.y < q.y + q.height && q.y < t.y + t.height) {
        if (t.x + t.width <= q.x) r = Math.min(r, Math.ceil((t.x + t.width + q.x) / 2))
        if (q.x + q.width <= t.x) x = Math.max(x, Math.floor((q.x + q.width + t.x) / 2))
      }
      if (t.x < q.x + q.width && q.x < t.x + t.width) {
        if (t.y + t.height <= q.y) b = Math.min(b, Math.ceil((t.y + t.height + q.y) / 2))
        if (q.y + q.height <= t.y) y = Math.max(y, Math.floor((q.y + q.height + t.y) / 2))
      }
    }
    t.region = { x, y, width: r - x, height: b - y }
  }
  return targets
}

export function targetAt(objects, x, y) {
  return objects
    .filter((p) => x >= p.x && x < p.x + p.width && y >= p.y && y < p.y + p.height)
    .sort((a, b) => a.width * a.height - b.width * b.height || b.confidence - a.confidence)[0]
}

export async function prepareSubject(doc, o, layer, provider, isolate = false) {
  if (!['people', 'subject', 'object'].includes(o.kind)) return o
  const engine = o.engine ?? 'auto',
    people = o.kind === 'people'
  if (engine === 'photocraft') {
    check(o.kind === 'object', 'PhotoCraft 适用于对象选择，请点选或拖框')
    const image = o.image || sampleSource(doc, layer, o.merged ?? !layer)
    const coverage = await craftSelection(doc, image, o, provider)
    return { op: 'select', kind: 'coverage', coverage, mode: o.mode, invert: o.invert,
      feather: o.feather, edges: o.edges, sourceEngine: engine }
  }
  check(['vision', 'offline', 'quick', 'local', 'auto'].includes(engine), '不支持的识别引擎')
  const vision = typeof provider === 'function' ? provider : provider?.vision,
    offline = provider?.offline
  if ((o.kind === 'object' || people) && o.x != null && o.y != null && o.width == null && o.height == null) {
    const x = number(o.x, 0, doc.width - 1, true),
      y = number(o.y, 0, doc.height - 1, true)
    const image = o.image || sampleSource(doc, layer, o.merged ?? !layer)
    const objects = await locateSubjects(doc, { ...o, image }, layer, provider)
    const target = targetAt(objects, x, y)
    check(target, '没有命中明确的目标，请拖框选择对象')
    const result = await prepareSubject(
      doc,
      { ...o, ...target.region, image },
      layer,
      provider,
      objects.length > 1,
    )
    if (result.kind !== 'coverage') delete result.image
    return result
  }
  const scoped = people && [o.x, o.y, o.width, o.height].some((k) => k != null)
  const box = o.kind === 'object' || scoped ? rectangleSelection(doc, o) : undefined
  if (o.kind === 'object' || scoped) check(box, '请在画布内框选对象')
  const region = box
    ? [
        box.x / doc.width,
        box.y / doc.height,
        (box.x + box.width) / doc.width,
        (box.y + box.height) / doc.height,
      ]
    : undefined
  const methods =
    engine === 'auto'
      ? [...(vision && !scoped ? ['vision'] : []), ...(offline ? ['offline'] : [])]
      : engine === 'local'
        ? []
        : [engine]
  let fallback, image
  for (const method of methods) {
    try {
      image ??= o.image || sampleSource(doc, layer, o.merged ?? !layer)
      let coverage, instances
      if (method === 'vision') {
        check(vision, '当前环境没有 Apple Vision 组件')
        check(!scoped, '框选单个人物请使用离线模型')
        const result = await vision({ png: encode(doc, image), kind: o.kind, region })
        check(!provider?.obsolete, '识别已取消')
        coverage = maskFromVision(doc, image, result)
        instances = result.count
      } else {
        check(offline, '此环境未加载离线模型')
        const { mask, width, height } = await offline({
          ...detectionPixels(image, o.kind, box),
          quick: method === 'quick',
        })
        check(!provider?.obsolete, '识别已取消')
        coverage = coverageFromMatte(
          doc,
          image,
          mask,
          number(width, 1, 4096, true),
          number(height, 1, 4096, true),
          box,
          isolate,
        )
      }
      check(coverage, '没有识别到明确的主体')
      return {
        op: 'select',
        kind: 'coverage',
        coverage,
        mode: o.mode,
        invert: o.invert,
        feather: o.feather,
        edges: o.edges,
        sourceEngine: method,
        instances,
      }
    } catch (error) {
      if (engine !== 'auto' || provider?.obsolete) throw error
      fallback = error.message
    }
  }
  check(!people, fallback || '选择人物需要离线模型或 Apple Vision')
  return { ...o, sourceEngine: 'local', ...(fallback ? { fallback } : {}) }
}
