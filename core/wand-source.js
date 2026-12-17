// Read straight document samples before the display transform. The first
// visit covers the point or averaging box. The second can stream the
// composite in tiles, including the separate black channel.
import { check } from './surface.js'
import { eachComponentTile, samplingDocument } from './compositor.js'
import { layerFrame } from './component-edit.js'
import { devicePlanes, separatedMode } from './process-pixels.js'
import { maxSample } from './channel-bytes.js'
import { clamp01 } from './blend.js'

function rasterSource(doc, depth, mode, frame, left, top, planes) {
  const max = maxSample(depth)
  const { width, height, data, plane } = frame
  return {
    mode,
    depth,
    max,
    each(box, visit) {
      const x1 = box.x + box.width,
        y1 = box.y + box.height
      for (let y = box.y; y < y1; y++) {
        const row = y - top
        let j = y * doc.width + box.x
        let p = row * width + box.x - left
        for (let x = box.x; x < x1; x++, j++, p++) {
          if (row < 0 || row >= height || x < left || x >= left + width) visit(j, 0, 0, 0, 0, 0)
          else if (plane) visit(j, plane[p], plane[p], plane[p], max, max)
          else if (planes)
            visit(j, planes[0][p], planes[1][p], planes[2][p], planes[3]?.[p] ?? max, data[p * 4 + 3])
          else visit(j, data[p * 4], data[p * 4 + 1], data[p * 4 + 2], max, data[p * 4 + 3])
        }
      }
    },
  }
}
function mergedSource(doc) {
  const { mode, depth, width } = doc
  const max = maxSample(depth)
  const raw = depth === 32 ? (v) => Math.fround(v) : (v) => Math.round(clamp01(v) * max)
  return {
    mode,
    depth,
    max,
    each(box, visit) {
      eachComponentTile(
        doc,
        (a, t) => {
          for (let y = t.y, i = 0; y < t.y + t.h; y++) {
            let j = y * width + t.x
            for (let x = 0; x < t.w; x++, i += 4, j++)
              visit(
                j,
                raw(a[i]),
                raw(a[i + 1]),
                raw(a[i + 2]),
                a.black ? raw(a.black[i / 4]) : max,
                raw(a[i + 3]),
              )
          }
        },
        true,
        box,
      )
    },
  }
}
export function wandSource(doc, layer, merged, image) {
  if (image) {
    if (image.plane) return rasterSource(doc, image.depth, 'Grayscale', image, image.left, image.top)
    check(
      image.width === doc.width &&
        image.height === doc.height &&
        image.data?.length === doc.width * doc.height * 4,
      '取样图像尺寸不符',
    )
    return rasterSource(doc, 8, 'RGB', image, 0, 0)
  }
  if (merged || !layer) return mergedSource(samplingDocument(doc))
  if (!layer.canvas) {
    check(layer.vectorMask || layer.children, '该图层没有可采样的像素，请选择对所有图层取样')
    return mergedSource({ ...doc, layers: [{ ...layer, hidden: false }], recompose: true })
  }
  const p = layerFrame(layer, doc.depth)
  const planes = separatedMode(doc) ? devicePlanes(doc, layer, p) : undefined
  return rasterSource(doc, doc.depth, doc.mode, p, layer.left, layer.top, planes)
}
