import { readTiffIndex, maxTiff } from './tiff-ifd.js'
import { colorModeBlock } from './hdr-header.js'
import { readTiffSamples } from './tiff-samples.js'
import { layerComposite } from './tiff-jpeg.js'
import { importTiffResources } from './tiff-metadata.js'
import { tiffLayerStream, tiffLayerSection } from './tiff-layers.js'
import { check, number } from './surface.js'
import { be16, be32, view, signature } from './resources.js'
import { concatBytes as join, planeBytes, maxSample, sampleType } from './channel-bytes.js'

import { rememberTiff, tiffSource } from './tiff-source.js'
export { nativeTiff } from './tiff-source.js'

// RGB from a white-matted PSD composite cannot uniquely reconstruct an
// unassociated TIFF. Reuse the original straight values, including colors
// under zero alpha, only when EVERY stored composite sample agrees.
export function originalTiffColors(doc, s, alpha, color) {
  if (!alpha || !doc.tiff || doc.tiff.alpha === 'none') return
  const bytes = tiffSource(doc)
  if (!bytes) return
  const index = readTiffIndex(bytes),
    page = index.pages[doc.tiff.page - 1]
  if (!page) return
  const src = readTiffSamples(index, page)
  if (src.mode !== s.mode || src.depth !== s.depth || src.width !== s.width || src.height !== s.height) return
  const a = src.opacity ?? src.extras[0]
  if (!a || a.some((v, i) => v !== alpha[i])) return
  const max = maxSample(s.depth)
  for (let c = 0; c < color.length; c++) {
    const p = src.colors[c],
      paper = s.mode === 9 && c ? (max + 1) / 2 : max
    for (let i = 0; i < p.length; i++) {
      const m = paper + ((p[i] - paper) * a[i]) / max
      if ((s.depth === 32 ? Math.fround(m) : Math.round(m)) !== color[c][i]) return
    }
  }
  return src.colors
}
const rotations = [
  null,
  null,
  { flipX: true },
  { angle: 180 },
  { flipY: true },
  { angle: 90, flipY: true },
  { angle: 90 },
  { angle: 90, flipX: true },
  { angle: -90 },
]

function composite(src) {
  const { width, height, depth, mode, opacity, colors, extras } = src
  const parts = [be16(0)]
  const encode = (p) => planeBytes(p, depth, width, height)
  for (let c = 0; c < colors.length; c++) {
    if (!opacity) {
      parts.push(encode(colors[c]))
      continue
    }
    const max = maxSample(depth),
      white = mode === 9 && c ? (max + 1) / 2 : max
    const plane = new (sampleType(depth))(width * height)
    for (let i = 0; i < plane.length; i++) {
      const q = white + ((colors[c][i] - white) * opacity[i]) / max
      plane[i] = depth === 32 ? q : Math.round(q)
    }
    parts.push(encode(plane))
  }
  if (opacity) parts.push(encode(opacity))
  for (const extra of extras) parts.push(encode(extra))
  return parts
}
export function decodeTiff(input, pageNumber = 1) {
  const index = readTiffIndex(input)
  const page = index.pages[number(pageNumber, 1, index.pages.length, true) - 1]
  check(!page.tags.has(50706), 'DNG 需要显影后再打开，避免将缩略图当作原图')
  const stream = tiffLayerStream(page.raw(37724))
  const orientation = page.num(274, 1),
    deferred = !!stream.layer && orientation !== 1
  check(Number.isInteger(orientation) && orientation >= 1 && orientation <= 8, 'TIFF 方向无效')
  const read = deferred ? { ...page, num: (id, ...args) => (id === 274 ? 1 : page.num(id, ...args)) } : page
  const src = readTiffSamples(index, read)
  const { width, height, depth, mode, samples, compression, tiles, photo, bits } = src
  const warnings = []
  check(mode !== 7 || !stream.layer, '多通道分色稿包含图层，请保留原件')
  if (
    !src.opacity &&
    src.extras.length &&
    (stream.marker || (stream.layer?.length >= 2 && view(stream.bytes).getInt16(stream.layer.data) < 0))
  ) {
    src.opacity = src.extras.shift()
    warnings.push('已按 Photoshop 图层标记识别第一个附加样本为透明度。')
  }
  const psb = stream.psb
  const resources = importTiffResources(index, page, src, warnings)
  const layers = tiffLayerSection(src, stream)
  const size =
    (width * height * samples * depth) / 8 + [...resources, ...layers].reduce((n, p) => n + p.length, 0)
  check(size <= maxTiff, '转换后的 PSD 超过 512 MiB')
  const header = [
    signature('8BPS'),
    be16(psb ? 2 : 1),
    new Uint8Array(6),
    be16(samples),
    be32(height),
    be32(width),
    be16(depth),
    be16(mode),
  ]
  const palette = src.palette ? [be32(768), src.palette] : [colorModeBlock(depth)]
  const bytes = join([...header, ...palette, ...resources, ...layers, ...composite(src)])
  const meta = {
    page: pageNumber,
    pages: index.pages.length,
    name: page.text(285),
    littleEndian: index.little,
    bigTiff: index.big,
    orientation,
    bits,
    photometric: photo,
    inks: src.inks,
    compression,
    tiles,
    planar: src.separate,
    layered: !!stream.layer,
    alpha: !src.opacity ? 'none' : src.associated ? 'associated' : 'straight',
  }
  if (src.inks) warnings.push('TIFF 自定义分色版已映射到多通道。与 Photoshop 接力编辑时请选择 PSD 或 PSB。')
  if (index.pages.length > 1)
    warnings.push(`当前为 TIFF 第 ${pageNumber} / ${index.pages.length} 页。编辑后另存只包含本页。`)
  if (page.tags.has(330)) warnings.push('此页含附属图像，修改后仅导出主图像和图层。')
  if (bits < 8 && depth === 8) warnings.push('已将低位深样本展开为 8 位。')
  if ([10, 12, 14].includes(bits)) warnings.push('已按原始范围扩展到 16 位。')
  if (orientation !== 1) warnings.push('已应用 TIFF 方向信息。')
  return { bytes, meta, warnings, rotation: deferred ? rotations[orientation] : null }
}
export function openTiff(bytes, page, host) {
  const raw = decodeTiff(bytes, page)
  let doc = host.openDocument(raw.bytes)
  check(
    !raw.meta.layered || (!doc.missingLayers && !doc.flattened),
    '图层数据未能完整解析，已停止以免合并为平面图。',
  )
  if (raw.meta.layered && raw.meta.compression === 7) {
    raw.meta.composite = 'jpeg'
    try {
      const candidate = layerComposite(doc, raw.bytes)
      if (candidate) {
        const reloaded = host.openDocument(candidate)
        if (!reloaded.flattened && !reloaded.missingLayers && reloaded.compatibility.editable) {
          doc = reloaded
          raw.meta.composite = 'layers'
        }
      }
    } catch {
      // The independently decoded print image remains available.
    }
    if (raw.meta.composite === 'jpeg')
      raw.warnings.push('图层合成与 TIFF 的 JPEG 页面无法安全匹配，已保留有损预览和原图层。')
  }
  if (raw.rotation) {
    host.applyOperation(doc, { op: 'rotateCanvas', ...raw.rotation })
    doc = host.openDocument(host.saveDocument(doc))
  }
  doc.tiff = raw.meta
  doc.compatibility.warnings.push(...raw.warnings)
  rememberTiff(doc.original, bytes)
  return doc
}
