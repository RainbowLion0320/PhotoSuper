// Build a structured-cloneable graph for background save. Layer and mask
// identity affects the splice plan. Keep aliases, raw text fragments, straight
// alpha, native plate sources and typed arrays intact across the worker boundary.
import { pdfSource, rememberPdf } from './pdf-layers.js'
import { tiffSource, rememberTiff } from './tiff-source.js'
import { engineBytes, rememberEngineBytes } from './engine-source.js'
import { straightData, attachData, captureView } from './precision.js'
import { plateSource, restorePlateSource } from './process-pixels.js'
import { withDescriptorLookup } from './descriptor-bytes.js'
import { surface } from './surface.js'

const binary = (x) => ArrayBuffer.isView(x) || x instanceof ArrayBuffer || x instanceof Date
const leaf = (v) => v === null || typeof v !== 'object' || binary(v)
function walk(x, copy, seen, replace) {
  if (leaf(x)) return x
  if (seen.has(x)) return seen.get(x)
  const visit = (o) => walk(o, copy, seen, replace)
  const token = replace(x, visit, seen)
  if (token) return token
  let out = copy
    ? Array.isArray(x)
      ? new Array(x.length)
      : x instanceof Map
        ? new Map()
        : x instanceof Set
          ? new Set()
          : {}
    : x
  seen.set(x, out)
  if (x instanceof Map) {
    const entries = [...x]
    if (!copy) x.clear()
    for (const [k, v] of entries) out.set(visit(k), visit(v))
  } else if (x instanceof Set) {
    const entries = [...x]
    if (!copy) x.clear()
    for (const v of entries) out.add(visit(v))
  } else {
    for (const key of Object.keys(x)) {
      const value = visit(x[key])
      if (key === '__proto__')
        Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true })
      else out[key] = value
    }
  }
  return out
}

export async function packDocument(
  d,
  yieldToUI = () => {},
  limit = 384 * 1024 * 1024,
  includeOriginal = false,
) {
  const seen = new Map(),
    surfaces = [],
    sources = [],
    text = [],
    descriptors = [],
    tiffs = [],
    pdfs = [],
    transfer = []
  let bytes = 0
  const doc = walk(d, true, seen, (x, visit, map) => {
    if (x.constructor?.name === 'ImageData' && x.data instanceof Uint8ClampedArray) {
      const image = { width: x.width, height: x.height, data: x.data }
      map.set(x, image)
      return image
    }
    if (typeof x.getContext !== 'function') return
    const token = {}
    map.set(x, token)
    bytes += x.width * x.height * 4
    if (bytes > limit) throw Error('图像较大，将在本机直接保存')
    sources.push(x)
    surfaces.push({ token })
    return token
  })
  for (const [from, to] of seen) {
    if (includeOriginal && from.pdf?.layered) {
      const original = pdfSource(from)
      if (original) pdfs.push([to.original, original])
    }
    if (includeOriginal && from.tiff?.layered && from.tiff.alpha !== 'none') {
      const original = tiffSource(from)
      if (original) tiffs.push([to.original, original])
    }
    const raw = engineBytes(from)
    if (raw) text.push([to, raw])
    if (typeof from.at === 'function' && Array.isArray(from.items) && Object.hasOwn(from, 'countPos')) {
      delete to.at
      descriptors.push(to)
    }
  }
  let started = performance.now()
  for (const [i, c] of sources.entries()) {
    const { width, height } = c
    const item = surfaces[i]
    // Some PSDs contain empty channel canvases.
    if (width < 1 || height < 1) throw Error('此文件需要直接保存')
    const rgba = c.getContext('2d').getImageData(0, 0, width, height).data
    const precise = straightData(c)
    const straight = precise && { width: precise.width, height: precise.height, data: precise.data }
    Object.assign(item, { width, height, rgba, straight, plates: plateSource(c) })
    // Skia's Node bindings return external ArrayBuffers that cannot be detached.
    if (typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement) transfer.push(rgba.buffer)
    if (performance.now() - started >= 9) {
      await yieldToUI()
      started = performance.now()
    }
  }
  return { payload: { doc, surfaces, text, descriptors, tiffs, pdfs }, transfer }
}

export function unpackDocument({ doc, surfaces, text, descriptors, tiffs = [], pdfs = [] }) {
  for (const [key, bytes] of pdfs) rememberPdf(key, bytes)
  for (const [key, bytes] of tiffs) rememberTiff(key, bytes)
  const canvases = new Map()
  for (const item of surfaces) {
    const { width, height, token, rgba, straight, plates } = item
    const canvas = surface(width, height)
    const ctx = canvas.getContext('2d')
    const pixels =
      typeof ImageData === 'function'
        ? new ImageData(rgba, width, height)
        : ctx.createImageData(width, height)
    if (pixels.data !== rgba) pixels.data.set(rgba)
    ctx.putImageData(pixels, 0, 0)
    item.rgba = null
    captureView(canvas, { width, height, data: rgba })
    if (straight) attachData(canvas, straight)
    if (plates) restorePlateSource(canvas, plates)
    canvases.set(token, canvas)
  }
  for (const record of descriptors) withDescriptorLookup(record)
  for (const [obj, raw] of text) rememberEngineBytes(obj, raw)
  return walk(doc, false, canvases, () => {})
}
