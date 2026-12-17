import { deviceComposite } from './component-edit.js'
import { separatedMode } from './process-pixels.js'
import { check, number } from './surface.js'
import { plateSamples, componentNames, componentCanvas } from './channels.js'
import { maxSample } from './channel-bytes.js'
import { userMask } from './user-mask.js'
import { filterCoverage } from './filter-resources.js'
import { readFrame, writeFrame } from './smart-filter.js'
import { renderDocument } from './raster.js'
import { renderPrecise } from './compositor.js'
import { attachData, nativeData, normalizedOutput, colorView } from './precision.js'
import {
  combineSelection,
  coverageBytes,
  invertedSelection,
  packedSelection,
  modifySelection,
  featherSelection,
  transformSelection,
} from './selection-mask.js'
import { selectionFromPlane, componentSelection, shapeSelection, pathSelection } from './selection-shape.js'
import { sampleSource, magicWand, colorRange, similarSelection, magneticPoints } from './selection-color.js'
import { refineSelection } from './selection-refine.js'
import { objectSelection, skySelection } from './segmentation.js'

export const selectionKinds = [
  'all',
  'none',
  'reselect',
  'invert',
  'rectangle',
  'ellipse',
  'row',
  'column',
  'lasso',
  'polygon',
  'magnetic',
  'brush',
  'wand',
  'quick',
  'object',
  'subject',
  'people',
  'sky',
  'colorRange',
  'grow',
  'similar',
  'expand',
  'contract',
  'smooth',
  'border',
  'feather',
  'transform',
  'refine',
  'transparency',
  'mask',
  'filterMask',
  'vector',
  'path',
  'channel',
  'component',
  'luminance',
]
export function calculateSelection(doc, o, layer) {
  const { width, height, selection } = doc,
    kind = o.kind
  const image = () => o.image || sampleSource(doc, layer, o.merged ?? !layer)
  const whole = { x: 0, y: 0, width, height }
  let s
  switch (kind) {
    case 'all':
      s = whole
      break
    case 'none':
      return null
    case 'reselect':
      check(doc.previousSelection, '还没有可重新载入的选区')
      s = doc.previousSelection
      break
    case 'coverage':
      s = o.coverage ? packedSelection(doc, o.coverage) : null
      break
    case 'invert':
      check(selection, '请先建立选区')
      return invertedSelection(doc, selection)
    case 'expand':
    case 'contract':
    case 'smooth':
    case 'border':
      return modifySelection(doc, selection, kind, o.radius, o.edges)
    case 'feather':
      check(selection, '请先建立选区')
      return featherSelection(doc, selection, o.radius, o.edges)
    case 'refine':
      return refineSelection(doc, selection, o, o.radius ? image() : null)
    case 'transform':
      return transformSelection(doc, selection, o)
    case 'rectangle':
    case 'ellipse':
    case 'lasso':
    case 'polygon':
    case 'brush':
    case 'column':
    case 'row':
      s = shapeSelection(doc, o)
      break
    case 'magnetic': {
      check(o.points?.length > 2, '磁性套索至少需要 3 个点')
      const line = magneticPoints(image(), [...o.points, o.points[0]], o.radius, o.contrast)
      s = shapeSelection(doc, { ...o, kind: 'polygon', points: line })
      break
    }
    case 'wand':
      s = magicWand(doc, layer, o)
      break
    case 'colorRange':
      s = colorRange(doc, image(), o)
      break
    case 'quick':
    case 'subject':
    case 'object':
      s = objectSelection(doc, image(), o)
      break
    case 'sky':
      s = skySelection(doc, image(), o)
      break
    case 'grow':
    case 'similar':
      return similarSelection(doc, o.image, selection, o, layer)
    case 'component': {
      const i = number(o.index, 0, (componentNames[doc.mode]?.length || 0) - 1, true)
      s = componentSelection(doc, componentCanvas(doc, i), 0, 0, 0)
      break
    }
    case 'luminance': {
      const values = new Uint8ClampedArray(width * height)
      const a = renderDocument(doc).getContext('2d').getImageData(0, 0, width, height).data
      for (let j = 0, i = 0; j < values.length; j++, i += 4)
        values[j] = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]
      s = packedSelection(doc, { width, height, mask: values })
      break
    }
    case 'channel':
      s = selectionFromPlane(doc, plateSamples(doc, o.index), maxSample(doc.depth))
      break
    case 'mask': {
      const m = layer && userMask(layer)
      check(m, '图层没有像素蒙版')
      s = componentSelection(doc, m.canvas, m.left || 0, m.top || 0, 0, (m.defaultColor || 0) / 255)
      break
    }
    case 'filterMask': {
      check(layer?.filterPixels, '请先建立智能滤镜蒙版')
      const a = filterCoverage(
        layer.filterPixels,
        { x: 0, y: 0, w: width, h: height },
        layer.placedLayer.filter.maskExtendWithWhite === false ? 0 : 1,
      )
      s = selectionFromPlane(doc, a)
      break
    }
    case 'vector':
      s = pathSelection(doc, layer?.vectorMask, o.antialias)
      break
    case 'path':
      s = pathSelection(
        doc,
        o.index == null || o.index === -1 ? doc.workPath : doc.savedPaths?.[o.index],
        o.antialias,
      )
      break
    case 'transparency': {
      check(layer, '请选择图层')
      if (layer.canvas) s = componentSelection(doc, layer.canvas, layer.left, layer.top, 3)
      else if (layer.vectorMask) s = pathSelection(doc, layer.vectorMask, o.antialias)
      else if (layer.children)
        s = componentSelection(
          doc,
          renderDocument({ ...doc, layers: [{ ...layer, hidden: false }], recompose: true }),
          0,
          0,
          3,
        )
      else s = whole
      break
    }
    default:
      throw Error('未知的选区类型')
  }
  if (o.invert) s = invertedSelection(doc, s)
  if (o.feather) s = featherSelection(doc, s, o.feather, o.edges)
  return combineSelection(doc, selection, s, o.mode)
}

export function editSelection(doc, o, layer) {
  const next = calculateSelection(doc, o, layer)
  // An empty AI selection must never cause the next fill or erase to target
  // the whole image. Explicit deselection is a separate command.
  if (o.kind !== 'none' && !o.allowEmpty) check(next, '没有选中像素。请调整取样范围或先建立选区。')
  if (doc.selection) doc.previousSelection = doc.selection
  doc.selection = next && o.sourceEngine ? { ...next, engine: o.sourceEngine, instances: o.instances } : next
}

export function selectedLayer(doc, layer, merged = false) {
  const s = doc.selection
  check(s, '请先建立选区')
  const { x, y, width: w, height: h } = s
  if (!merged) check(layer?.canvas, '请选择含像素的图层')
  if (separatedMode(doc)) {
    const source = merged
      ? doc
      : {
          ...doc,
          layers: [
            {
              ...layer,
              hidden: false,
              opacity: 1,
              blendMode: 'normal',
              fillOpacity: 1,
              clipping: false,
              mask: null,
              vectorMask: null,
              effects: null,
              blendingRanges: null,
              channelBlendingRestrictions: null,
            },
          ],
          recompose: true,
        }
    const canvas = deviceComposite(source, s)
    return { canvas, left: x, top: y, right: x + w, bottom: y + h }
  }
  // Extract same-depth storage directly. A 32-bit HDR channel may contain
  // negative or over-white samples that are invisible in the display canvas.
  const precise = doc.depth > 8 && (merged ? renderPrecise(doc) : nativeData(layer.canvas))
  if (precise) {
    const dest = normalizedOutput(w, h, doc.depth)
    const dx = x - (merged ? 0 : layer.left || 0)
    const dy = y - (merged ? 0 : layer.top || 0)
    const x0 = Math.max(0, -dx),
      x1 = Math.min(w, precise.width - dx)
    let found = false
    if (x0 < x1)
      for (let row = Math.max(0, -dy); row < Math.min(h, precise.height - dy); row++) {
        const start = ((row + dy) * precise.width + x0 + dx) * 4
        dest.data.set(precise.data.subarray(start, start + (x1 - x0) * 4), 4 * (row * w + x0))
        for (let i = row * w + x0; i < row * w + x1; i++) {
          const k = i * 4 + 3
          if (s.mask) {
            const alpha = dest.data[k] * (s.mask[i] / 255)
            dest.data[k] = doc.depth === 32 ? alpha : Math.round(alpha)
          }
          if (dest.data[k] > 0) found = true
        }
      }
    check(found, '所选范围内没有可复制的像素')
    return {
      canvas: attachData(colorView(dest), dest),
      left: x,
      top: y,
      right: x + w,
      bottom: y + h,
    }
  }
  const src = merged ? { canvas: renderDocument(doc), left: 0, top: 0 } : layer
  const area = { x, y, w, h }
  const a = readFrame(src, area)
  let hasPixels = false
  for (let i = 3, j = 0; i < a.length; i += 4, j++) {
    if (s.mask) a[i] *= s.mask[j] / 255
    if (a[i] > 0) hasPixels = true
  }
  check(hasPixels, '所选范围内没有可复制的像素')
  return writeFrame(a, area, doc.depth)
}
// Restore areas outside the fractional selection, mixing premultiplied
// colors and alpha so partially erased edge pixels keep their color.
export function constrainChange(canvas, left, top, original, selection, unclipped = false) {
  if (!selection || (!selection.mask && !unclipped)) return
  const { x, y, width, height } = selection
  const x0 = unclipped ? left : Math.max(left, x),
    y0 = unclipped ? top : Math.max(top, y)
  const x1 = unclipped ? left + canvas.width : Math.min(x + width, left + canvas.width)
  const y1 = unclipped ? top + canvas.height : Math.min(y + height, top + canvas.height)
  if (x0 >= x1 || y0 >= y1) return
  const w = x1 - x0,
    rows = Math.max(1, Math.floor(262144 / w))
  const target = canvas.getContext('2d'),
    prior = original?.canvas?.getContext('2d')
  for (let j = y0; j < y1; j += rows) {
    const h = Math.min(rows, y1 - j)
    const p = target.getImageData(x0 - left, j - top, w, h),
      out = p.data
    const old = prior?.getImageData(x0 - (original.left || 0), j - (original.top || 0), w, h).data
    const weights = coverageBytes(selection, { x: x0, y: j, width: w, height: h })
    for (let i = 0, k = 0; i < out.length; i += 4, k++) {
      if (weights[k] === 255) continue
      const t = weights[k] / 255,
        wa = t * out[i + 3],
        wb = old ? (1 - t) * old[i + 3] : 0,
        alpha = wa + wb
      if (!alpha) out[i] = out[i + 1] = out[i + 2] = 0
      else if (wb) for (let c = i; c < i + 3; c++) out[c] = (out[c] * wa + old[c] * wb) / alpha
      out[i + 3] = alpha
    }
    target.putImageData(p, x0 - left, j - top)
  }
}
