// Switch the outer file version without decoding or serializing nested
// descriptors, linked PSBs, filter resources, or unrecognized records.
// See Adobe Photoshop File Formats, Layer and Mask Information.
import { be16, be32, signature, view } from './resources.js'
import { colorModeBlock } from './hdr-header.js'
import { check } from './surface.js'
import { scanLayerStream, scanPSD, channelSize, wideBlock } from './preserve.js'
import { unpackRows } from './merged.js'
import { concatBytes as join } from './channel-bytes.js'

const size = (parts) => parts.reduce((n, p) => n + p.byteLength, 0)
const append = (parts, items) => {
  for (const item of items) parts.push(item)
}
function length(n, large) {
  check(n >= 0 && n <= 0xffffffff, '区段过大，无法安全改写长度')
  return large ? join([be32(0), be32(n)]) : be32(n)
}
// These wide records also occur with the older signature in files
// produced by Photoshop. The size field is still eight bytes in PSB.
const implicit = new Set(['lnk2', 'LMsk', 'Lr16'])
const wide = signature('8B64'),
  narrow = signature('8BIM')

export const blockSignature = (key, large) => (large && !implicit.has(key) ? wide : narrow)

export function versionTable(data, rows, from, to) {
  const v = view(data),
    step = from ? 4 : 2,
    newStep = to ? 4 : 2
  check(rows * step === data.length, '压缩行表长度无效')
  const table = new Uint8Array(rows * newStep),
    out = view(table)
  let total = 0,
    overflow = false
  for (let i = 0; i < rows; i++) {
    const n = from ? v.getUint32(i * step) : v.getUint16(i * step)
    total += n
    if (to) out.setUint32(i * newStep, n)
    else if (n > 0xffff) overflow = true
    else out.setUint16(i * newStep, n)
  }
  return { table, total, overflow }
}

// A channel in a layer has its own two-byte compression field. All the
// merged channels share one, followed by a single planar row count table.
function channel(ctx, start, end, width, rows, depth, merged = false) {
  const { bytes, v, from, to } = ctx
  const data = bytes.subarray(start, end)
  if (!data.length) return [data]
  check(data.length >= 2, '通道压缩信息被截断')
  const codec = v.getUint16(start)
  if (codec !== 1 || data.length === 2) return [data]
  const step = from ? 4 : 2
  const first = start + 2,
    payload = first + step * rows
  check(rows >= 0 && rows <= (merged ? 56 : 1) * 300000 && payload <= end, '压缩行数与通道大小不符')
  const { table, total, overflow } = versionTable(bytes.subarray(first, payload), rows, from, to)
  check(payload + total <= end, '压缩行超过通道范围')
  if (!overflow) return [bytes.subarray(start, first), table, bytes.subarray(payload, end)]
  // 32-bit PSB rows may need more than a PSD's 16-bit field can hold.
  // Expand this plane only. Never wrap the count or quantize a sample.
  const rowBytes = Math.ceil((width * depth) / 8)
  check(
    width > 0 && width <= 300000 && rowBytes * rows <= ctx.remaining,
    '长行展开超出内存预算，请继续存储 PSB',
  )
  ctx.remaining -= rowBytes * rows
  const plain = unpackRows(
    { counts: bytes.subarray(first, payload), payload: bytes.subarray(payload, payload + total) },
    rowBytes,
    rows,
    true,
  )
  return [be16(0), plain, bytes.subarray(payload + total, end)]
}
function tags(ctx, start, end, blocks, global = false) {
  const { bytes, from, to, v } = ctx
  const parts = []
  let p = start
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i],
      large = to && wideBlock(b.key)
    const nested = global && ['Lr16', 'Lr32', 'Layr'].includes(b.key) && b.length > 0
    if (!nested && large === b.large) continue
    const body = nested
      ? stream(
          ctx,
          b.data,
          b.end,
          b.key === 'Lr16' ? 16 : b.key === 'Lr32' ? 32 : 8,
          scanLayerStream(bytes, v, b.data, b.end, from).records,
        )
      : [bytes.subarray(b.data, b.end)]
    const n = size(body)
    parts.push(
      bytes.subarray(p, b.start),
      blockSignature(b.key, large),
      bytes.subarray(b.start + 4, b.start + 8),
      length(n, large),
    )
    append(parts, body)
    p = b.end
    if (nested && n % 4 !== b.length % 4) {
      // Global tag lengths exclude external padding. Retain any further
      // gaps, including unrecognized data after the last record.
      const gap = (blocks[i + 1]?.start ?? end) - b.end
      p += Math.min(gap, (4 - (b.length % 4)) % 4)
      parts.push(new Uint8Array((4 - (n % 4)) % 4))
    }
  }
  parts.push(bytes.subarray(p, end))
  return parts
}
export function versionMetadata(bytes, r, to) {
  const extra = tags({ bytes, to }, r.mask, r.end, r.blocks)
  const head = [bytes.subarray(r.blend, r.blend + 12), length(size(extra), false)]
  append(head, extra)
  return head
}
function recordParts(ctx, r, depth) {
  const { bytes, to } = ctx
  const header = [bytes.subarray(r.start, r.start + 18)],
    pixels = []
  for (const c of r.channels) {
    const [w, h] = c.length > 2 && ctx.v.getUint16(c.start) === 1 ? channelSize(bytes, r, c.id) : [0, 0]
    const parts = channel(ctx, c.start, c.end, w, h, depth)
    header.push(be16(c.id), length(size(parts), to))
    append(pixels, parts)
  }
  append(header, versionMetadata(bytes, r, to))
  return { header, pixels }
}
function stream(ctx, start, end, depth, records) {
  if (!records.length) return [ctx.bytes.subarray(start, end)]
  const parts = [ctx.bytes.subarray(start, start + 2)],
    data = []
  for (const r of records) {
    const { header, pixels } = recordParts(ctx, r, depth)
    append(parts, header)
    append(data, pixels)
  }
  append(parts, data)
  parts.push(ctx.bytes.subarray(records.at(-1).dataEnd, end))
  return parts
}
const context = (bytes, from, to) => ({ bytes, v: view(bytes), from, to, remaining: 512 * 1024 * 1024 })

// A carried layer may outlive its source document. Only migrate the
// selected record, never duplicate an entire source for each paste.
export function versionedLayer(carried, depth, psb) {
  const { bytes, record: r } = carried
  if (r.psb === psb) return carried
  const { header, pixels } = recordParts(context(bytes, r.psb, psb), r, depth)
  const parts = [be16(1)]
  append(parts, header)
  append(parts, pixels)
  const data = join(parts)
  const {
    records: [record],
  } = scanLayerStream(data, view(data), 0, data.length, psb)
  return { bytes: data, record }
}

export function convertVersion(bytes, psb) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes)
  check(typeof psb === 'boolean', '请选择 PSD 或 PSB')
  const s = scanPSD(bytes)
  if (s.psb === psb) return bytes
  const edge = psb ? 300000 : 30000
  check(
    s.width > 0 && s.height > 0 && s.width <= edge && s.height <= edge,
    (psb ? 'PSB' : 'PSD') + ' 单边最多 ' + edge + ' 像素，请保留原稿',
  )
  check(s.channels > 0 && s.channels <= 56 && [1, 8, 16, 32].includes(s.depth), '原始通道数或位深无效')
  const ctx = context(bytes, s.psb, psb)
  const section = []
  if (s.infoEnd > s.info) {
    const first = s.info + s.sectionBytes
    const records = s.active ? scanLayerStream(bytes, ctx.v, first, s.infoEnd, s.psb).records : s.records
    const primary = stream(ctx, first, s.infoEnd, s.depth, records)
    const n = size(primary)
    section.push(length(n, psb))
    append(section, primary)
    if (n % 2 === (s.infoEnd - first) % 2) section.push(bytes.subarray(s.infoEnd, s.global))
    else if (n % 2 && s.global < s.composite) section.push(Uint8Array.of(0))
    append(section, tags(ctx, s.global, s.composite, s.globalBlocks, true))
  }
  const parts = [
    bytes.subarray(0, 4),
    be16(psb ? 2 : 1),
    ...(s.depth === 32 && s.resources === 30
      ? [bytes.subarray(6,26),colorModeBlock(32),bytes.subarray(30,s.layerMask)]
      : [bytes.subarray(6, s.layerMask)]),
    length(size(section), psb),
  ]
  append(parts, section)
  append(parts, channel(ctx, s.composite, bytes.length, s.width, s.height * s.channels, s.depth, true))
  const output = join(parts),
    o = scanPSD(output)
  check(
    o.psb === psb && o.records.length === s.records.length && o.globalKeys.join('') === s.globalKeys.join(''),
    '转换后图层结构有差异，已保留原稿',
  )
  return output
}
