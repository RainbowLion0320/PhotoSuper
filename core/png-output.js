import { eachComponentTile, renderDocument } from './compositor.js'
import { straightData, encodeLinear } from './precision.js'
import { dimensions, check } from './surface.js'
import { sampleField } from './warp-map.js'
import { blendIf } from './blend.js'
import { profileOf, sameProfile } from './color-profile.js'
import { sourceProfile, mapped, mappedFloat, displayCanvas } from './color-view.js'
import { embedProfile } from './color-export.js'
import { embedRasterInfo } from './info-raster.js'
import { encodePng } from './png-pixels.js'

function singleLayer(doc) {
  if (doc.layers.length !== 1 || !['RGB', 'Grayscale'].includes(doc.mode) || doc.duotone) return
  const l = doc.layers[0]
  if (!l.canvas || l.type !== 'pixel' || l.left || l.top || l.hidden || l.clipping || l.effects ||
      l.mask || l.vectorMask || l.knockout || l.adjustment || l.channelBlendingRestrictions?.length ||
      l.opacity !== 1 || (l.fillOpacity ?? 1) !== 1 || l.blendMode !== 'normal' || blendIf(l.blendingRanges) ||
      l.canvas.width !== doc.width || l.canvas.height !== doc.height) return
  const pixels = straightData(l.canvas)
  if (pixels?.data.BYTES_PER_ELEMENT * 8 === doc.depth) return pixels
}

// Full-resolution, straight-alpha samples. Never use a display preview as
// the input for a 16-bit RGB/gray export. Convert profiles before quantizing.
export function rasterFrame(doc, options = {}) {
  const { depth = 8, colorSpace = 'srgb', proof, width = doc.width, height = doc.height } = options
  check(depth === 8 || depth === 16, 'PNG 位深应为 8 或 16')
  dimensions(width, height)
  check(['document', 'srgb', 'untagged'].includes(colorSpace), 'PNG 导出空间无效')
  check(!proof || colorSpace === 'srgb', '校样预览只能导出到 sRGB')
  const srgb = profileOf('srgb')
  const from = doc.duotone ? srgb : sourceProfile(doc)
  if (colorSpace === 'document')
    check(!doc.profileIssue && doc.profile && doc.depth !== 32 && !doc.duotone &&
      ['RGB', 'Grayscale'].includes(doc.mode) && doc.profile.mode === doc.mode,
    '原配置 PNG 需要嵌入有效配置的 RGB 或灰度整数文档')
  const gray = doc.mode === 'Grayscale' && colorSpace !== 'srgb'
  const profile = colorSpace === 'srgb' ? srgb : colorSpace === 'document' ? doc.profile : null
  const hdr = doc.depth === 32
  const tx = colorSpace === 'srgb' && !doc.duotone && (proof || hdr || !sameProfile(from, srgb))
    ? hdr ? mappedFloat(from, proof) : mapped(from, proof, depth / 8)
    : null
  const max = depth === 16 ? 65535 : 255
  const ArrayType = depth === 16 ? Uint16Array : Uint8ClampedArray
  const single = singleLayer(doc)
  const unchanged = single && !tx && single.data.BYTES_PER_ELEMENT * 8 === depth && !gray
  const data = unchanged ? single.data : new ArrayType(doc.width * doc.height * 4)

  function storeTile(src, x, y, w, h, scale) {
    const mappedRGBA = hdr && tx ? tx(src, true) : src
    for (let j = 0, i = 0; j < h; j++) {
      let n = ((y + j) * doc.width + x) * 4
      for (let k = 0; k < w; k++, i += 4, n += 4) {
        for (let c = 0; c < 4; c++) {
          const v = mappedRGBA[i + c] / scale
          const value = hdr && !tx && c < 3 ? encodeLinear(v) : v
          data[n + c] = Math.max(0, Math.min(max, Math.round(value * max)))
        }
        if (doc.mode === 'Grayscale' && !hdr) {
          const g = Math.round((299 * data[n] + 587 * data[n + 1] + 114 * data[n + 2]) / 1000)
          data[n] = data[n + 1] = data[n + 2] = g
        }
      }
    }
  }

  if (!unchanged) {
    if (doc.duotone) {
      const c = displayCanvas(doc, renderDocument(doc), proof)
      storeTile(c.getContext('2d').getImageData(0, 0, doc.width, doc.height).data, 0, 0, doc.width, doc.height, 255)
    } else if (single) {
      const scale = hdr ? 1 : doc.depth === 16 ? 65535 : 255
      const rows = Math.max(1, Math.floor(65536 / doc.width))
      for (let y = 0; y < doc.height; y += rows) {
        const h = Math.min(rows, doc.height - y)
        storeTile(single.data.subarray(y * doc.width * 4, (y + h) * doc.width * 4), 0, y, doc.width, h, scale)
      }
    } else eachComponentTile(doc, (values, b) => storeTile(values, b.x, b.y, b.w, b.h, 1), false)
    if (tx && !hdr) for (let i = 0; i < data.length; i += 262144) tx(data.subarray(i, i + 262144))
  }

  let frame = { width: doc.width, height: doc.height, data }
  if (width !== doc.width || height !== doc.height) {
    const sx = doc.width / width, sy = doc.height / height
    frame = sampleField(frame, width, height, (x, y, point) => {
      point[0] = (x + 0.5) * sx - 0.5
      point[1] = (y + 0.5) * sy - 0.5
    }, 'bicubic')
  }
  return { frame, gray, profile, depth }
}

export function pngOutput(doc, options = {}) {
  const { frame, gray, profile, depth } = rasterFrame(doc, options)
  const { width, height } = frame
  const raw = encodePng(frame, { gray, resolution: doc.resolution })
  const tagged = profile ? embedProfile(raw, profile, width, height) : raw
  const bytes = embedRasterInfo(doc, tagged, options.metadata, width, height, profile)
  return { width, height, bytes, profile, depth, mode: gray ? 'Grayscale' : 'RGB' }
}
