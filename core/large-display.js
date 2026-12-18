// Read just the rendering descriptors in document coordinates. Omit pixel
// streams, placed files and text engines. This lets us measure the sampling
// margin *before* reading any of the (potentially multi-GB) channel bodies.
import { check } from './surface.js'
import { be16, be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { stackSection } from './large-window.js'
import { readPhotoshop } from './psd-codec.js'
import { styleReach } from './styles.js'
import { styleOrigin } from './style-record.js'
import { featherReach } from './mask-feather.js'
import { paintBounds } from './fills.js'
import { pageReader, readRange } from './large-source.js'
import { decodePatternRecord } from './pattern-library.js'

const fx = new Set(['lfx2', 'lmfx', 'lrFX', 'lfxs'])
const vectors = new Set(['vmsk', 'vsms'])
const boards = new Set(['artb', 'artd', 'abdd'])
const drawing = new Set([
  ...fx,
  ...vectors,
  ...boards,
  'lmgm',
  'vmgm',
  'fxrp',
  'SoCo',
  'GdFl',
  'PtFl',
  'vscg',
  'vstk',
  'sn2P',
])
const has = (record, keys) => record.keys.some((k) => keys.has(k))

function descriptorHeader(r) {
  const tags = r.blocks.filter((b) => drawing.has(b.key)).map((b) => r.bytes.subarray(b.start, b.end))
  // Omit section dividers so the descriptors map directly to record
  // indices. Mask rectangles and parameters are verbatim and no canvas
  // is allocated, even for a full-size mask or an off-canvas layer.
  const extra = join([r.bytes.subarray(r.mask, r.tags), ...tags])
  return {
    header: join([
      r.bytes.subarray(0, 16),
      be16(0),
      r.bytes.subarray(r.blend, r.blend + 12),
      be32(extra.length),
      extra,
    ]),
    pixels: [],
  }
}

const bounds = (a) =>
  a && a.right > a.left && a.bottom > a.top ? { width: a.right - a.left, height: a.bottom - a.top } : null
export function descriptorLayers(s, only) {
  const records = only
    ? [only]
    : s.records.filter((r) => r.divider !== 3 && !r.hidden && (r.ranges > r.mask + 4 || has(r, drawing)))
  const meta = new Map()
  if (!records.length) return meta
  const section = stackSection(8, records.map(descriptorHeader), false, s.psb)
  const bytes = join([
    signature('8BPS'),
    be16(s.psb ? 2 : 1),
    new Uint8Array(6),
    be16(3),
    be32(s.height),
    be32(s.width),
    be16(8),
    be16(3),
    be32(0),
    be32(0),
    section,
    be16(0),
  ])
  const { children } = readPhotoshop(bytes, {
    skipLayerImageData: true,
    skipCompositeImageData: true,
    skipThumbnail: true,
    totalMemoryLimit: 96 * 1024 * 1024,
  })
  check(children?.length === records.length, '无法核对局部样式和蒙版')
  records.forEach((r, i) => {
    const l = children[i]
    check(!has(r, fx) || l.effects, '无法读取图层样式，请单独保存区域')
    if (l.effects) l.styleOrigin = styleOrigin(l, r, r.bytes)
    check(!has(r, vectors) || l.vectorMask, '无法读取矢量蒙版，请单独保存区域')
    check(!has(r, boards) || l.artboard, '无法读取画板边界，请单独保存区域')
    check(
      !l.mask?.positionRelativeToLayer && !l.realMask?.positionRelativeToLayer,
      '相对坐标蒙版需要完整文档合成，请单独保存区域',
    )
    check(!l.realMask || (l.mask?.fromVectorData && l.vectorMask), '复合蒙版缺少矢量边界，请单独保存区域')
    const m = l.mask
    l.sourcePaintBounds = paintBounds({ ...l, canvas: bounds(r), mask: m && { ...m, canvas: bounds(m) } }, s)
    meta.set(r.index, l)
  })
  return meta
}

export function regionDisplay(s, target, resolution) {
  const meta = descriptorLayers(s)
  // Margins compound only through nested group effects. Sibling effects
  // sample their own inputs and do not require a sum across the whole stack.
  let reach = 0,
    affected = 0
  const path = [0]
  for (let i = s.records.length - 1; i >= 0; i--) {
    const r = s.records[i],
      l = meta.get(r.index)
    if (r.divider === 3) {
      path.pop()
      continue
    }
    const style = styleReach(l?.effects, { resolution })
    const mask = l?.mask
    const feather = Math.max(
      featherReach(mask?.userMaskFeather),
      featherReach(mask?.vectorMaskFeather, s.versionInfo?.readerName),
    )
    const pad = path.at(-1) + style
    if (r.divider) path.push(pad)
    reach = Math.max(reach, pad + feather)
    if (r.index === target.layer)
      affected = pad + (target.changes.has(-2) || target.changes.has(-3) ? feather : 0)
  }
  check(Number.isFinite(reach) && reach <= 3072, '效果或羽化范围过大，请单独保存区域')
  return { meta, reach, affected }
}
// The global pattern library can dwarf the region. Walk only the short
// names and record sizes and fetch pixels solely for patterns used by FX.
export async function regionPatterns(s, info, signal) {
  const needed = new Set()
  for (const { effects } of info.meta.values()) {
    if (!effects || effects.disabled) continue
    for (const e of Object.values(effects).flat()) {
      if (e?.enabled === false || e?.present === false || !e?.pattern?.id) continue
      needed.add(e.pattern.id)
    }
  }
  if (!needed.size) return
  const get = pageReader(s.source, signal, 8192)
  const result = []
  let budget = 48 * 1024 * 1024,
    count = 0
  for (const b of s.globalBlocks) {
    if (!['Patt', 'Pat2', 'Pat3'].includes(b.key)) continue
    for (let pos = b.data; pos + 20 <= b.end; ) {
      check(++count <= 65536, '图案数量过多，请单独保存区域')
      const start = pos,
        head = view(await get(pos, 20))
      const length = 4 + Math.ceil(head.getUint32(0) / 4) * 4
      pos += length
      const idOffset = start + 20 + head.getUint32(16) * 2
      check(idOffset < pos && pos <= b.end, '图案记录长度异常')
      const size = (await get(idOffset, 1))[0]
      check(idOffset + 1 + size <= pos, '图案编号不完整')
      const id = String.fromCharCode(...(await get(idOffset + 1, size)))
      if (!needed.has(id)) continue
      check(length <= budget, '图案超过局部预览内存限制')
      const pattern = decodePatternRecord(await readRange(s.source, start, length, signal), budget)
      check(pattern.id === id, '图案编号不匹配')
      budget -= pattern.data.length + (pattern.samples?.byteLength || 0)
      result.push(pattern)
      needed.delete(id)
      if (!needed.size) return result
    }
  }
  throw Error('局部图层样式使用了缺失的图案，请单独保存区域')
}
export function applyDisplay(layer, info) {
  const l = info.meta.get(layer.source)
  if (!l) return
  for (const key of [
    'effects',
    'styleOrigin',
    'vectorMask',
    'usingAlignedRendering',
    'layerMaskAsGlobalMask',
    'vectorMaskAsGlobalMask',
    'referencePoint',
    'artboard',
    'sourcePaintBounds',
  ]) {
    if (l[key] !== undefined) layer[key] = l[key]
  }
  // Retain the distinction between a baked vector fill and a pixel layer
  // with a vector mask. The former already has its silhouette in the cache.
  if (l.vectorFill && layer.canvas) {
    layer.vectorFill = l.vectorFill
    layer.vectorStroke = l.vectorStroke
  }
}
