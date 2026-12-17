// A whole-file version switch on a seekable source. Bound working memory
// by the record directory and changed row tables instead of the canvas.
import { check } from './surface.js'
import { view, be16, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { channelSize, wideBlock } from './preserve.js'
import { unpackRows } from './merged.js'
import { blockSignature, versionTable, versionMetadata } from './psd-version.js'
import { largeIndex } from './large-index.js'
import { colorModeBlock } from './hdr-header.js'
import { fieldLength, growth, replace } from './large-splice.js'
import { readRange, pageReader, spliceSource, cancelled } from './large-source.js'

export async function flipLarge(s, signal, progress) {
  const to = !s.psb,
    source = s.source
  check(to || Math.max(s.width, s.height) <= 30000, 'PSD 单边最多 30,000 像素')
  check(!s.ambiguous, '原稿包含多个图层区，请先使用常规编辑器另存')
  const get = pageReader(source, signal, 32768)
  const edits = []
  let budget = 192 * 1024 * 1024
  const spend = (n) => {
    budget -= n
    check(budget >= 0, '换版时要重建的行表和长行超过 192 MiB，请保留原格式')
  }
  async function plane(c, r) {
    const { start, end, length } = c
    if (!length) return 0
    check(length >= 2, '通道头不完整')
    if (length === 2 || view(await get(start, 2)).getUint16(0) !== 1) return length
    const [width, rows] = r ? channelSize(r.bytes, r, c.id) : [s.width, s.height * s.channels]
    const n = rows * (s.psb ? 4 : 2)
    check(rows >= 0 && rows <= (r ? 1 : 56) * 300000 && start + 2 + n <= end, '通道行数无效')
    spend(rows * (to ? 4 : 2))
    const counts = await get(start + 2, n)
    const { total, overflow, table } = versionTable(counts, rows, s.psb, to)
    const payload = start + 2 + n
    check(payload + total <= end, '压缩行表超出通道范围')
    if (!overflow) {
      edits.push(replace(start + 2, payload, table))
      return length + table.length - n
    }
    const stride = Math.ceil((width * s.depth) / 8)
    check(width > 0 && width <= 300000, '长行宽度异常')
    spend(rows * stride)
    let pos = payload
    const lengths = view(counts),
      parts = [be16(0)]
    for (let i = 0; i < rows; i++) {
      const size = lengths.getUint32(4 * i)
      const raw = unpackRows(
        { payload: await get(pos, size), counts: counts.subarray(4 * i, 4 * i + 4) },
        stride,
        1,
        true,
      )
      parts.push(raw)
      pos += size
    }
    edits.push({ start, end: pos, parts })
    return 2 + rows * stride + end - pos
  }

  let previous = Date.now()
  for (const r of s.records) {
    cancelled(signal)
    if (Date.now() - previous >= 65) {
      progress?.((r.index / s.records.length) * 0.8)
      await new Promise((resolve) => setTimeout(resolve, 0))
      previous = Date.now()
    }
    const header = [r.bytes.subarray(0, 18)]
    for (const c of r.channels) header.push(be16(c.id), fieldLength(await plane(c, r), to))
    for (const part of versionMetadata(r.bytes, r, to)) header.push(part)
    edits.push(replace(r.fileStart, r.fileEnd, join(header)))
  }
  const delta = growth(edits)
  for (const [i, t] of s.globalBlocks.entries()) {
    const wide = to && wideBlock(t.key)
    if (t !== s.active && wide === t.large) continue
    const n = t.length + (t === s.active ? delta : 0)
    edits.push(replace(t.start, t.data, blockSignature(t.key, wide), signature(t.key), fieldLength(n, wide)))
    if (t === s.active && n % 4 !== t.length % 4) {
      const gap = (s.globalBlocks[i + 1]?.start ?? s.composite) - t.end
      const pad = Math.min(gap, (4 - (t.length % 4)) % 4)
      edits.push(replace(t.end, t.end + pad, new Uint8Array((4 - (n % 4)) % 4)))
    }
  }
  if (s.infoEnd > s.info) {
    const first = s.info + (s.psb ? 8 : 4)
    const len = s.infoEnd - first + (s.active ? 0 : delta)
    edits.push(replace(s.info, first, fieldLength(len, to)))
    if (!s.active && delta % 2 !== 0)
      edits.push(replace(s.infoEnd, s.global, new Uint8Array(s.global < s.composite ? len % 2 : 0)))
  }
  edits.push(replace(s.layerMask, s.info, fieldLength(s.composite - s.info + growth(edits), to)))
  edits.push(replace(4, 6, be16(to ? 2 : 1)))
  // Outside both the layer and mask section and the Lr32 block.
  if (s.depth === 32 && s.resources === 30) edits.push(replace(26, 30, colorModeBlock(32)))
  progress?.(0.8)
  await plane({ start: s.composite, end: source.size, length: source.size - s.composite }, null)
  const output = spliceSource(source, edits)
  check(to || output.size <= 0x7fffffff, '转换后超过 PSD 文件容量，请继续使用 PSB')
  const index = await largeIndex(output, signal)
  check(
    index.psb === to &&
      index.width === s.width &&
      index.height === s.height &&
      index.records.length === s.records.length &&
      index.globalBlocks.length === s.globalBlocks.length,
    '新文档结构回读有差异',
  )
  for (const [i, r] of index.records.entries()) {
    const prior = s.records[i]
    check(
      r.name === prior.name &&
        r.id === prior.id &&
        r.keys.join('') === prior.keys.join('') &&
        r.channels.length === prior.channels.length,
      '转换后图层读回有差异',
    )
  }
  progress?.(1)
  return { output, index }
}
