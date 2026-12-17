// Photoshop TIFF tags 37724 and 34377. Retain the original PSD layer
// records, channel compression and every global block when repacking.
import { check } from './surface.js'
import { taggedBlocks } from './preserve.js'
import { be16, be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { modeLayers } from './mode-record.js'
import { changeTiffOrder } from './tiff-order.js'

const ordinary = 'Adobe Photoshop Document Data Block\0',
  large = 'Adobe Photoshop Document Data V0002\0'
const markers = new Set(['Mtrn', 'MTrn', 'Mt16', 'Mt32'])
const layerKeys = new Set(['Layr', 'Lr16', 'Lr32'])
const order = (b) => String.fromCharCode(...b.subarray(0, 4))
const padding = (n) => new Uint8Array((4 - (n % 4)) % 4)
const len = (n, big) => (big ? join([be32(0), be32(n)]) : be32(n))
const empty = new Uint8Array()
const mask = Uint8Array.of(0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 50, 128, 0)
export function tiffResourceStream(data) {
  if (!data?.length) return empty
  if (['MIB8', '46B8'].includes(order(data))) return changeTiffOrder(data, { resources: true })
  check(order(data) === '8BIM', 'TIFF 的图像资源签名异常')
  return data
}
export function tiffLayerStream(data) {
  if (!data?.length) return { psb: false, blocks: [], bytes: empty }
  const header = new TextDecoder().decode(data.subarray(0, 36))
  check(header === ordinary || header === large, 'TIFF 中的 Photoshop 图层签名异常')
  let bytes = data.subarray(36)
  const sig = order(bytes),
    psb = header === large || sig === '8B64' || sig === '46B8'
  const little = sig === 'MIB8' || sig === '46B8'
  if (little) bytes = changeTiffOrder(bytes, { psb })
  const blocks = taggedBlocks(bytes, view(bytes), 0, bytes.length, psb)
  // Do not silently interpret a damaged layer tag as a flattened page.
  // Keep unknown printable resource keys intact for other producers.
  check(blocks.every((b) => /^[\x20-\x7e]{4}$/.test(b.key)), 'TIFF 的 Photoshop 图层数据块标识异常')
  const lists = blocks.filter((b) => layerKeys.has(b.key))
  check(lists.length <= 1, 'TIFF 有多个图层数据区段')
  const layer = lists[0]
  const global = blocks.filter((b) => b.key === 'LMsk')
  check(global.length <= 1, 'TIFF 有多个全局蒙版')
  return {
    psb,
    little,
    layer,
    bytes,
    blocks,
    mask: global[0],
    marker: blocks.some((b) => markers.has(b.key)),
  }
}
function tagged(key, data, big = false, includePad = false) {
  const pad = padding(data.length)
  return join([signature('8BIM' + key), len(data.length + (includePad ? pad.length : 0), big), data, pad])
}
function carrying(block, bytes) {
  return [bytes.subarray(block.start, block.end), padding(block.end - block.start)]
}
export function tiffLayerSection(src, stream) {
  const { psb, bytes, layer, blocks, mask: global } = stream
  const { opacity, depth, width, height, colors } = src
  check(!layer || layer.length >= 2, 'TIFF 图层数量字段被截断')
  const info = layer ? bytes.subarray(layer.data, layer.end) : empty
  const n = info.length ? Math.abs(view(info).getInt16(0)) : 0
  if (n) {
    check(
      depth === (layer.key === 'Layr' ? 8 : layer.key === 'Lr16' ? 16 : 32),
      'TIFF 合成图和图层位深不一致',
    )
  }
  if (!n && opacity) {
    check(
      !global && !blocks.some((b) => !markers.has(b.key) && !layerKeys.has(b.key)),
      '缺少可用的 TIFF 图层，不能丢弃已有蒙版及资源',
    )
    return modeLayers(empty, { psb, width, height, depth, globalKeys: [] }, () => ({ depth }), true, true, {
      planes: colors,
      alpha: opacity,
    })
  }
  if (!n && !global && !blocks.length) return [len(0, psb)]
  const parts = []
  const main = n ? join([be16(opacity ? -n : n), info.subarray(2)]) : empty
  if (depth === 8 && n) {
    const pad = padding(main.length)
    parts.push(len(main.length + pad.length, psb), main, pad)
  } else parts.push(len(0, psb))
  if (global) parts.push(be32(global.length), bytes.subarray(global.data, global.end))
  else parts.push(be32(0))
  if (opacity && (depth !== 8 || stream.marker))
    parts.push(tagged(depth === 8 ? 'Mtrn' : 'Mt' + depth, empty, psb))
  if (n && depth !== 8) parts.push(tagged('Lr' + depth, main, psb))
  for (const b of blocks) {
    if (b === global || b === layer || markers.has(b.key)) continue
    parts.push(...carrying(b, bytes))
  }
  const size = parts.reduce((a, b) => a + b.length, 0)
  return [len(size, psb), ...parts]
}
export function photoshopTiffLayers(bytes, s, little) {
  check(!s.ambiguous, 'PSD 有多份图层数据，无法无损写为 TIFF')
  const { psb, hasMergedAlpha: alpha, depth, records, globalBlocks } = s
  const originalMasks = globalBlocks.filter((b) => b.key === 'LMsk')
  check(originalMasks.length <= 1, 'PSD 有多个全局蒙版记录')
  const other = globalBlocks.filter((b) => b.key !== 'LMsk' && !markers.has(b.key) && !layerKeys.has(b.key))
  if (!records.length && !other.length && !originalMasks.length && s.globalTags <= s.global + 4) return
  const chunks = []
  if (records.length) {
    const key = depth === 8 ? 'Layr' : 'Lr' + depth
    const separate = alpha && s.channels > (s.mode === 4 ? 5 : s.mode === 3 || s.mode === 9 ? 4 : 2)
    const end = records.at(-1).dataEnd
    check(
      bytes.subarray(end, s.recordEnd).every((n) => !n),
      '图层数据后存在未知字节，无法重排 TIFF 填充',
    )
    const body = join([
      be16(alpha && !separate ? -records.length : records.length),
      bytes.subarray(s.recordStart + 2, end),
    ])
    chunks.push(tagged(key, body, psb, true))
    if (separate) chunks.push(tagged('MTrn', empty))
  }
  const firstMask = originalMasks[0]
  const embedded = firstMask && bytes.subarray(firstMask.data, firstMask.end)
  const direct = s.globalTags > s.global + 4 ? bytes.subarray(s.global + 4, s.globalTags) : undefined
  if (embedded && direct)
    check(
      embedded.length === direct.length && embedded.every((v, i) => direct[i] === v),
      '两套全局蒙版不一致，请保留 PSD',
    )
  const userMask = direct ?? embedded ?? mask
  chunks.push(tagged('LMsk', userMask, psb))
  if (!other.some((b) => ['Patt', 'Pat2', 'Pat3'].includes(b.key))) chunks.push(tagged('Patt', empty))
  for (const b of other) chunks.push(...carrying(b, bytes))
  if (!other.some((b) => b.key === 'FMsk')) chunks.push(tagged('FMsk', mask.subarray(0, 12), psb))
  const body = join(chunks)
  const payload = little ? changeTiffOrder(body, { psb, toLittle: true }) : body
  return join([signature(psb ? large : ordinary), payload])
}
