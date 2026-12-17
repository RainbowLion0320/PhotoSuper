// Standalone Photoshop PAT v1 stores the same pattern records as a PSD
// without the enclosing u32 lengths or padding. Keep the native VMAL bytes
// for reuse, including planes that have no screen equivalent.
import reader from 'ag-psd/dist/psdReader.js'
import writer from 'ag-psd/dist/psdWriter.js'
import { be16, be32, view, signature, unicode } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { check } from './surface.js'
import { labToRgb } from './colors.js'
import { uniqueId } from './smart.js'
import { nativePattern, patternSampleBudget, writeNativePattern } from './pattern-native.js'

export const maxPAT = 64 * 1024 * 1024
const maxSamples = 24 * 1024 * 1024
const phry = join([
  be32(16),
  unicode(''),
  be32(0),
  signature('null'),
  be32(1),
  be32(9),
  signature('hierarchyVlLs'),
  be32(0),
])
const trailer = join([signature('8BIMphry'), be32(phry.length), phry])
const tag = (bytes, pos = 0) => String.fromCharCode(...bytes.subarray(pos, pos + 4))
function checkSize(w, h) {
  check(
    Number.isInteger(w) &&
      w > 0 &&
      w <= 16384 &&
      Number.isInteger(h) &&
      h > 0 &&
      h <= 16384 &&
      w * h <= maxSamples,
    '图案尺寸超出工作范围',
  )
}
function inspect(bytes, start) {
  const v = view(bytes),
    length = bytes.length
  const u32 = (pos) => {
    check(pos + 4 <= length, '图案记录不完整')
    return v.getUint32(pos)
  }
  check(u32(start) === 1, '不支持此图案版本')
  const mode = u32(start + 4)
  check([1, 2, 3, 4, 7, 8, 9].includes(mode), '不支持此图案颜色模式')
  const nameSize = u32(start + 12)
  check(nameSize <= 16384, '图案名称过长')
  const idPos = start + 16 + 2 * nameSize
  check(idPos < length && bytes[idPos] > 0, '图案没有有效的标识')
  let index = idPos + 1 + bytes[idPos]
  if (mode === 2) {
    index += 768
    if (u32(index) !== 3) index += 4
  }
  check(u32(index) === 3, '图案虚拟内存表无效')
  const end = index + 8 + u32(index + 4)
  check(end <= length && end >= index + 28, '图案虚拟内存表截断')
  const h = u32(index + 16) - u32(index + 8),
    w = u32(index + 20) - u32(index + 12)
  checkSize(w, h)
  const count = u32(index + 24)
  check(count <= 64, '图案通道数超出范围')
  let pos = index + 28
  const slots = []
  for (let i = 0; i < count + 2; i++) {
    check(pos + 4 <= end, '图案通道表不完整')
    const at = pos,
      active = u32(pos)
    pos += 4
    if (!active) continue
    const size = u32(pos)
    pos += 4
    if (!size) continue
    check(size >= 23 && pos + size <= end, '图案色版超出记录范围')
    slots.push({ i, start: at, end: pos + size, depth: v.getUint16(pos + 20) || u32(pos) })
    pos += size
  }
  check(slots.length, '图案没有色版')
  return { mode, w, h, end, count, slots, index }
}
export function patternInfo(record) {
  const { mode, slots } = inspect(record.data, 4)
  return { mode, depth: slots[0].depth }
}
export function framePattern(raw) {
  const data = new Uint8Array(4 + Math.ceil(raw.length / 4) * 4)
  view(data).setUint32(0, raw.length)
  data.set(raw, 4)
  return { key: 'Patt', data }
}
export function unframePattern(record) {
  check(record?.data?.length > 24, '图案缺少原始数据')
  const bytes = record.data
  const { end } = inspect(bytes, 4)
  check(end <= 4 + view(bytes).getUint32(0), '图案记录长度与内容不符')
  return bytes.subarray(4, end)
}
function screen(raw, meta, budget = patternSampleBudget) {
  const { mode, index, count, slots } = meta
  const colors = slots.filter((s) => s.i <= count)
  let copy = framePattern(raw).data
  if (mode === 7 || mode === 8) {
    // The fourth colour plate of a multichannel pattern isn't alpha.
    // Limit only the preview copy to its first three separations.
    const n = colors.length >= 3 ? 3 : 1
    const data = join([
      raw.subarray(0, index + 28),
      ...colors.slice(0, n).map((s) => raw.subarray(s.start, s.end)),
      ...Array.from({ length: count + 1 - n }, () => be32(0)),
      ...slots.filter((s) => s.i === count + 1).map((s) => raw.subarray(s.start, s.end)),
      ...(slots.some((s) => s.i === count + 1) ? [] : [be32(0)]),
    ])
    view(data).setUint32(index + 4, data.length - index - 8)
    copy = framePattern(data).data
    view(copy).setUint32(8, n === 3 ? 3 : 1)
  }
  if (mode === 9) view(copy).setUint32(8, 3)
  const r = reader.createReader(copy.buffer)
  r.totalMemoryLimit = 192 * 1024 * 1024
  const p = reader.readPattern(r)
  check(p?.data.length === meta.w * meta.h * 4, '图案解码失败')
  if (mode === 9) {
    for (let i = 0; i < p.data.length; i += 4) {
      const q = labToRgb(p.data[i] / 255, p.data[i + 1] / 128 - 1, p.data[i + 2] / 128 - 1)
      for (let k = 0; k < 3; k++) p.data[i + k] = Math.round(q[k] * 255)
    }
  }
  return nativePattern(p, raw, meta, budget)
}
export function upgradePattern(pattern, data, budget) {
  const raw = data.subarray(4)
  const meta = inspect(raw, 0)
  return nativePattern(pattern, raw, meta, budget)
}
export function decodePatternRecord(data, budget, sampleBudget) {
  const raw = data.subarray(4)
  const meta = inspect(raw, 0)
  check(meta.w * meta.h * 4 <= budget, '图案占用过大')
  return screen(
    raw.subarray(0, meta.end),
    meta,
    sampleBudget ?? Math.min(patternSampleBudget, budget - meta.w * meta.h * 4),
  )
}
export function makePattern(w, h, pixels, name, id = uniqueId()) {
  checkSize(w, h)
  check(
    typeof name === 'string' && name.trim() && name.length <= 1024 && !name.includes('\0'),
    '请填写有效的图案名称',
  )
  check(pixels?.length === w * h * 4, '图案像素缺失')
  const pattern = {
    id,
    name: name.trim(),
    x: h,
    y: w,
    bounds: { x: 0, y: 0, w, h },
    data: pixels.BYTES_PER_ELEMENT > 1 ? new Uint8Array(pixels.length) : new Uint8Array(pixels),
  }
  if (pixels instanceof Uint16Array || pixels instanceof Float32Array)
    return writeNativePattern(pattern, pixels)
  const buffer = writer.createWriter()
  writer.writePattern(buffer, pattern)
  // ag-psd includes 4-byte padding in its size, Photoshop excludes it.
  const data = new Uint8Array(writer.getWriterBuffer(buffer))
  const { end } = inspect(data, 4)
  view(data).setUint32(0, end - 4)
  return { pattern, record: { key: 'Patt', data }, mode: 3, depth: 8 }
}
function readGimp(bytes) {
  const v = view(bytes)
  const start = v.getUint32(0),
    w = v.getUint32(8),
    h = v.getUint32(12),
    n = v.getUint32(16)
  check(v.getUint32(4) === 1 && start >= 24 && start <= 65536 && n >= 1 && n <= 4, 'GIMP 图案头无效')
  checkSize(w, h)
  check(bytes.length === start + w * h * n, 'GIMP 图案记录不完整')
  const name = new TextDecoder().decode(bytes.subarray(24, start)).replace(/\0+$/, '').trim() || 'GIMP 图案'
  const data = new Uint8Array(w * h * 4)
  for (let j = start, i = 0; i < data.length; i += 4, j += n) {
    data[i] = bytes[j]
    data[i + 1] = bytes[n < 3 ? j : j + 1]
    data[i + 2] = bytes[n < 3 ? j : j + 2]
    data[i + 3] = n % 2 ? 255 : bytes[j + n - 1]
  }
  return { format: 'gimp', entries: [makePattern(w, h, data, name)], warnings: [] }
}
export function writeGimp(pattern) {
  const { w, h } = pattern.bounds
  checkSize(w, h)
  const name = new TextEncoder().encode(pattern.name + '\0')
  check(24 + name.length + pattern.data.length <= maxPAT, '图案导出超出 64 MiB')
  return join([
    be32(24 + name.length),
    be32(1),
    be32(w),
    be32(h),
    be32(4),
    signature('GPAT'),
    name,
    pattern.data,
  ])
}
export function readPAT(bytes) {
  check(
    bytes instanceof Uint8Array && bytes.length >= 10 && bytes.length <= maxPAT,
    '图案库必须在 64 MiB 以内',
  )
  if (tag(bytes, 20) === 'GPAT' && tag(bytes) !== '8BPT') return readGimp(bytes)
  const v = view(bytes)
  check(tag(bytes) === '8BPT' && v.getUint16(4) === 1, '请使用 Photoshop PAT v1 或 GIMP PAT v1 图案库')
  const count = v.getUint32(6)
  check(count >= 1 && count <= 4096, '图案库应有 1 到 4096 条记录')
  let pos = 10,
    area = 0
  let budget = patternSampleBudget
  const entries = [],
    warnings = new Set()
  for (let i = 0; i < count; i++) {
    const meta = inspect(bytes, pos)
    area += meta.w * meta.h
    check(area <= maxSamples, '图案库总像素过多，请使用较小的预设集')
    const raw = bytes.subarray(pos, meta.end)
    const item = screen(
      raw,
      {
        ...meta,
        index: meta.index - pos,
        slots: meta.slots.map((s) => ({ ...s, start: s.start - pos, end: s.end - pos })),
      },
      budget,
    )
    budget -= item.samples?.byteLength || 0
    const depth = meta.slots[0].depth
    entries.push({ pattern: item, record: framePattern(raw), mode: meta.mode, depth })
    if (![1, 3].includes(meta.mode) || (depth !== 8 && !item.samples))
      warnings.add('部分图案以近似 8 位颜色显示，原始色版随 PAT 和 PSD 保存。')
    pos = meta.end
  }
  const extra = bytes.subarray(pos)
  if (extra.length)
    check(
      tag(extra) === '8BIM' && extra.length >= 12 && view(extra).getUint32(8) <= extra.length - 12,
      '图案库尾部数据无效',
    )
  return { format: 'photoshop', entries, warnings: [...warnings], extra }
}
export function writePAT(entries, extra = trailer) {
  check(entries?.length > 0 && entries.length <= 4096, '请选择要导出的图案')
  const rows = entries.map((e) => unframePattern(e.record))
  check(rows.reduce((n, r) => n + r.length, 10 + extra.length) <= maxPAT, '图案库超出 64 MiB')
  return join([signature('8BPT'), be16(1), be32(rows.length), ...rows, extra])
}
export function patternSummary({ pattern: p, mode, depth }, index) {
  return { index, id: p.id, name: p.name, width: p.bounds.w, height: p.bounds.h, mode, depth }
}
