// PSD/PSB directory for random-access sources. Decode the same layer
// headers as the editor, skip composite pixels and embedded file bodies.
import { view } from './resources.js'
import { check } from './surface.js'
import { readHeader, psdModes } from './psd-header.js'
import { wideBlock, requiredWideBlock, streamedLayerHeader } from './preserve.js'
import { colorCount } from './merged.js'
import { pageReader, checkedRange } from './large-source.js'

const code = (b, p = 0) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3])
const sig = (s) => s === '8BIM' || s === '8B64'
const at = (v, i, wide = false) => (wide ? Number(v.getBigUint64(i)) : v.getUint32(i))
const align = (n, k) => Math.ceil(n / k) * k
const streams = new Set(['Layr', 'Lr16', 'Lr32'])

async function readResources(get, first, end) {
  const list = []
  let p = first
  while (p < end) {
    check(list.length < 65536 && p + 12 <= end, '图像资源头不完整或数量过多')
    const header = await get(p, 7)
    const size = p + 6 + align(1 + header[6], 2)
    check(size + 4 <= end, '图像资源名长度异常')
    const length = view(await get(size, 4)).getUint32(0)
    const next = size + 4 + align(length, 2)
    check(next <= end, '图像资源越界')
    list.push({
      start: p,
      id: view(header).getUint16(4),
      standard: code(header) === '8BIM',
      size,
      data: size + 4,
      length,
      end: next,
    })
    p = next
  }
  return list
}

async function readTags(get, first, end, psb) {
  const blocks = []
  let p = first,
    padding = 0
  while (p < end) {
    const head = await get(p, Math.min(16, end - p))
    if (!head[0]) {
      const nonzero = head.findIndex((v) => v !== 0)
      padding += nonzero < 0 ? head.length : nonzero
      check(padding <= 4096, '全局附加块之间的填充异常')
      p += nonzero < 0 ? head.length : nonzero
      continue
    }
    padding = 0
    check(blocks.length < 65536 && head.length >= 12 && sig(code(head)), '附加记录头不完整或数量过多')
    const key = code(head, 4),
      v = view(head)
    const large =
      code(head) === '8B64' ||
      (psb &&
        (requiredWideBlock(key) ||
          (wideBlock(key) && head.length >= 16 && !at(v, 8) && !sig(code(head, 12)))))
    const data = p + (large ? 16 : 12)
    check(data <= end, '附加记录长度不完整')
    const length = at(v, 8, large)
    check(length <= end - data, '附加记录越界 · ' + key)
    blocks.push({ key, large, start: p, data, length, end: data + length })
    p = data + length
  }
  return blocks
}

async function layerList(get, s) {
  const { psb, recordStart: start, recordEnd: end } = s
  const records = []
  if (start >= end) return { records, count: 0 }
  check(start + 2 <= end, '图层记录不完整')
  const count = view(await get(start, 2)).getInt16(0)
  let p = start + 2
  for (let i = 0; i < Math.abs(count); i++) {
    check(p + 18 <= end, '图层头不完整')
    const n = view(await get(p + 16, 2)).getUint16(0)
    const size = p + 18 + n * (psb ? 10 : 6) + 12
    check(n <= 56 && size + 4 <= end, '图层通道信息越界')
    const next = size + 4 + view(await get(size, 4)).getUint32(0)
    check(next <= end && next - start <= 128 * 1024 * 1024, '图层元数据越界或超过 128 MiB')
    const bytes = new Uint8Array(await get(p, next - p))
    const record = streamedLayerHeader(bytes, psb)
    // Within a record, tag, mask and flag offsets index its compact header.
    // The pixel stream and fileStart/fileEnd are always absolute.
    records.push({ ...record, bytes, fileStart: p, fileEnd: next, index: i })
    p = next
  }
  for (const r of records) {
    r.dataStart = p
    for (const c of r.channels) {
      check(c.length <= end - p, '图层像素区越界')
      c.start = p
      p += c.length
      c.end = p
    }
    r.dataEnd = p
  }
  check(end - p <= 3, '图层区尾部有未识别的数据')
  return { records, count }
}

export async function largeIndex(source, signal) {
  check(Number.isSafeInteger(source.size) && source.size >= 34, '文件大小无效')
  const get = pageReader(source, signal)
  const s = { ...readHeader(await get(0, 26)), source }
  const { psb, depth } = s
  const field = psb ? 8 : 4
  async function endOf(p, limit, large = false) {
    const skip = large ? 8 : 4
    check(p + skip <= limit, '区段长度不完整')
    const n = at(view(await get(p, skip)), 0, large)
    check(n <= limit - p - skip, '大文档区段长度超过原文件')
    return p + skip + n
  }
  s.resources = await endOf(26, source.size)
  s.layerMask = await endOf(s.resources, source.size)
  s.composite = await endOf(s.layerMask, source.size, psb)
  checkedRange(source, s.composite, 2)
  s.codec = view(await get(s.composite, 2)).getUint16(0)
  s.assets = await readResources(get, s.resources + 4, s.layerMask)
  const version = s.assets.find((r) => r.standard && r.id === 1057 && r.length >= 5)
  if (version) {
    // Region rendering also needs the original reader generation. Keep
    // the optional Unicode strings bounded, even on a malformed record.
    const b = await get(version.data, Math.min(version.length, 1024))
    s.noComposite = view(b).getUint32(0) === 1 && b[4] === 0
    if (b.length >= 13 && view(b).getUint32(0) === 1) {
      const pos = 9 + 2 * view(b).getUint32(5)
      if (pos + 4 <= b.length) {
        const end = pos + 4 + 2 * view(b).getUint32(pos)
        if (end <= b.length)
          s.versionInfo = { readerName: new TextDecoder('utf-16be').decode(b.subarray(pos + 4, end)) }
      }
    }
  }
  s.info = s.layerMask + field
  s.infoEnd = s.info === s.composite ? s.info : await endOf(s.info, s.composite, psb)
  s.global = s.infoEnd === s.composite ? s.composite : s.info + align(s.infoEnd - s.info, 2)
  if (s.global < s.composite && s.composite - s.global < 4)
    check(!(await get(s.global, s.composite - s.global)).some(Boolean), '全局蒙版长度不完整')
  s.globalTags = s.composite - s.global >= 4 ? await endOf(s.global, s.composite) : s.composite
  const blocks = (s.globalBlocks = await readTags(get, s.globalTags, s.composite, psb))
  const options = blocks.filter((b) => streams.has(b.key) && b.length >= 2)
  const key = depth === 16 ? 'Lr16' : depth === 32 ? 'Lr32' : 'Layr'
  s.active = options.find((b) => b.key === key) || options[0]
  const primary = s.info + field
  s.ambiguous =
    options.length > 1 || !!(s.active && primary + 2 <= s.infoEnd && view(await get(primary, 2)).getInt16(0))
  s.recordStart = s.active?.data ?? primary
  s.recordEnd = s.active?.end ?? s.infoEnd
  Object.assign(s, await layerList(get, s))
  s.hasMergedAlpha =
    s.count < 0 ||
    (s.channels > colorCount(s.mode) && blocks.some((b) => ['Mtrn', 'Mt16', 'Mt32'].includes(b.key)))
  // A small number of third-party layer stacks expose transparency as
  // an unnamed final composite plane, without a signed count (e.g. SAI).
  // Preserve this distinction for the user, matching the canvas reader.
  s.inferredAlpha =
    !s.hasMergedAlpha &&
    [1, 3, 4, 9].includes(s.mode) &&
    s.channels === colorCount(s.mode) + 1 &&
    !s.assets.some((a) => a.standard && [1006, 1045, 1053, 1077].includes(a.id)) &&
    s.records.some((r) => r.channels.some((c) => c.id === -1 && c.length > 2))
  if (s.inferredAlpha) s.hasMergedAlpha = true
  if (
    s.codec === 0 &&
    s.composite + 2 + Math.ceil((s.width * depth) / 8) * s.height * s.channels > source.size
  )
    s.noComposite = true
  return s
}

export function largeInfo(s, offset = 0, limit = 200) {
  const layers = s.records
    .slice()
    .reverse()
    .filter((r) => r.divider !== 3)
  return {
    format: s.psb ? 'PSB' : 'PSD',
    bytes: s.source.size,
    width: s.width,
    height: s.height,
    mode: psdModes[s.mode] || 'Unknown',
    depth: s.depth,
    channels: s.channels,
    mergedAlpha: s.hasMergedAlpha,
    inferredAlpha: s.inferredAlpha,
    codec: ['raw', 'rle', 'zip', 'zipPrediction'][s.codec] || 'unknown',
    composite: !s.noComposite,
    ambiguous: s.ambiguous,
    layerCount: layers.length,
    offset,
    layers: layers.slice(offset, offset + limit).map((r) => ({
      index: r.index,
      id: r.id,
      name: r.name,
      visible: !r.hidden,
      opacity: r.opacity,
      left: r.left,
      top: r.top,
      width: r.right - r.left,
      height: r.bottom - r.top,
      group: !!r.divider,
      mask: r.channels.some((c) => c.id === -2 && c.length > 2),
      realMask: r.channels.some((c) => c.id === -3 && c.length > 2),
      pixels: r.channels.some((c) => c.id >= 0 && c.length > 2),
      smart: r.keys.some((k) => ['SoLd', 'SoLE', 'PlLd'].includes(k)),
      text: r.keys.includes('TySh'),
    })),
    ...(offset + limit < layers.length ? { next: offset + limit } : {}),
  }
}
