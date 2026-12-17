import { paintBounds } from './fills.js'
import { patternOrigin } from './pattern-origin.js'
import { documentPattern } from './pattern-sample.js'

// An absent angle alone is not evidence of legacy sampling. Compare only
// visible, decisive pixels of one paint in a complete RGB file. Ignore
// regions covered by later text/paint so adding a layer need not change
// the sampling of an untouched pattern.
// The saved PAT, adjustment/style descriptors and scale stay untouched.
export function detectPatternSampling(doc) {
  if (doc.mode !== 'RGB' || doc.depth !== 8 || !doc.patterns?.length || !doc.composite ||
      doc.versionInfo?.hasRealMergedData === false || doc.missingLayers || doc.flattened ||
      doc.width !== doc.composite.width || doc.height !== doc.composite.height) return
  const above = []
  let layer
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const top = doc.layers[i]
    if (top.hidden || top.opacity === 0) continue
    if (top.effects?.patternOverlay || top.vectorFill?.type === 'pattern') {
      layer = top
      break
    }
    if (top.children || top.effects || top.adjustment || top.clipping || top.vectorFill ||
        !top.canvas || above.length >= 8) return
    above.push(top)
  }
  if (!layer || layer.children || layer.clipping || layer.blendMode !== 'normal' ||
      layer.opacity !== 1 || (layer.fillOpacity ?? 1) !== 1) return
  const overlay = layer.effects?.patternOverlay
  const effect = overlay && !layer.effects.disabled && overlay.enabled !== false && overlay.present !== false
  const paint = effect ? overlay : layer.vectorFill
  if (!paint || (!effect && (paint.type !== 'pattern' || layer.vectorMask || layer.vectorStroke?.strokeEnabled)) ||
      paint.angle != null ||
      (paint.opacity ?? 1) !== 1 || (paint.blendMode ?? 'normal') !== 'normal') return
  const percent = Math.round((paint.scale ?? 1) * 100)
  if (!(percent > 0 && percent < 100) || percent === 50 || percent === 25) return
  const patternId = (paint.pattern || paint).id
  const tile = doc.patterns.find((p) => p.id === patternId)
  if (!tile?.data || tile.samples || !tile.bounds?.w || !tile.bounds.h ||
      tile.data.length !== tile.bounds.w * tile.bounds.h * 4 ||
      tile.data.length * Math.ceil(Math.log2(100 / percent)) > 4 * 1024 * 1024) return

  const rect = paintBounds(layer, doc)
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y))
  const w = Math.min(doc.width, Math.ceil(rect.x + rect.w)) - x0
  const h = Math.min(doc.height, Math.ceil(rect.y + rect.h)) - y0
  if (!(w * h >= 64 && w > 0 && h > 0)) return
  const origin = effect ? layer.referencePoint || rect : patternOrigin(layer, paint)
  const ox = (paint.align === false ? 0 : origin.x) + (paint.phase?.x || 0)
  const oy = (paint.align === false ? 0 : origin.y) + (paint.phase?.y || 0)
  const modern = documentPattern(doc, tile, percent / 100, 0, ox, oy)
  const reduced = documentPattern(doc, tile, percent / 100, 0, ox, oy, true)

  // Sample at most nine disjoint patches, even if the page is very large.
  const ctx = doc.composite.getContext('2d')
  const a = [], b = []
  let samples = 0, matched = 0
  const nx = Math.min(3, Math.ceil(w / 32)), ny = Math.min(3, Math.ceil(h / 32))
  const sw = Math.min(32, Math.floor(w / nx)), sh = Math.min(32, Math.floor(h / ny))
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const left = x0 + Math.floor(((i + 0.5) * w) / nx - sw / 2)
      const top = y0 + Math.floor(((j + 0.5) * h) / ny - sh / 2)
      const page = ctx.getImageData(left, top, sw, sh).data
      const coverage = (l) => l.canvas.getContext('2d').getImageData(
        left - (l.left || 0), top - (l.top || 0), sw, sh,
      ).data
      const layerPixels = layer.canvas && coverage(layer)
      const over = above.map(coverage)
      for (let y = 0, k = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++, k += 4) {
          if (page[k + 3] !== 255 || (layerPixels && layerPixels[k + 3] !== 255) ||
              over.some((data) => data[k + 3])) continue
          modern(left + x, top + y, a)
          reduced(left + x, top + y, b)
          if (a[3] !== 1 || b[3] !== 1 ||
              Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) < 4) continue
          samples++
          if (Math.abs(page[k] - b[0]) <= 1 && Math.abs(page[k + 1] - b[1]) <= 1 &&
              Math.abs(page[k + 2] - b[2]) <= 1) matched++
        }
      }
    }
  }
  if (matched < 64 || matched < samples * 0.98) return
  return { layer, hint: { target: effect ? 'overlay' : 'fill', patternId, percent, matched, samples } }
}
