// Optional export to Photoshop's 0..32768 working levels. Only the outer
// layer channels and merged planes change. Never rewrite an object, text,
// adjustment, ICC profile, layer metadata, or the user's source in place.
import { channelSize, scanPSD } from './preserve.js'
import { layerBytes, layerChannelData } from './pixel-preservation.js'
import { assembledPlanes, compositePlanes, encodePlane, unpackRows } from './merged.js'
import { concatBytes as join } from './channel-bytes.js'
import { photoshopWord } from './precision-word.js'
import { view } from './resources.js'
import { check, dimensions } from './surface.js'

function workingLevels(raw, stats, field) {
  const source = view(raw)
  let buffer, next
  let count = 0
  for (let i = 0; i < raw.byteLength; i += 2) {
    const word = source.getUint16(i)
    const aligned = photoshopWord(word)
    if (word === aligned) continue
    if (!buffer) {
      // Buffer.slice() can alias the input when called from the CLI.
      buffer = new Uint8Array(raw)
      next = view(buffer)
    }
    next.setUint16(i, aligned)
    count++
  }
  stats.samples += raw.byteLength / 2
  stats[field] += count
  if (count) stats.changedPlanes++
  return buffer
}

const cap = 512 * 1024 * 1024

function layers(bytes, scan, stats) {
  const { records, recordStart, recordEnd, psb, sectionBytes } = scan
  if (!records.length) return
  const headers = []
  const payloads = []
  let length = 2
  for (const r of records) {
    const header = new Uint8Array(bytes.subarray(r.start, r.end))
    const sizes = view(header)
    length += header.length
    for (const [i, c] of r.channels.entries()) {
      let data = bytes.subarray(c.start, c.end)
      if (c.length > 2) {
        check(c.id >= -3, '遇到未知的图层通道，请按原精度保存')
        const [w, h] = channelSize(bytes, r, c.id)
        dimensions(w, h)
        const samples = layerBytes(bytes, c, w, h, 16, psb)
        const changed = workingLevels(samples, stats, 'layerSamples')
        if (changed) {
          data = layerChannelData(changed, w, h, 16, psb)
          // The high 32 bits of a PSB channel length are already zero.
          sizes.setUint32(18 + (i + 1) * (sectionBytes + 2) - 4, data.length)
        }
      }
      length += data.length
      check(length <= cap, '调整后的图层区太大，请按原精度保存')
      payloads.push(data)
    }
    headers.push(header)
  }
  if (!stats.layerSamples) return
  const tail = bytes.subarray(records.at(-1).dataEnd, recordEnd)
  check(tail.every((v) => v === 0), '图层记录末尾有未识别数据，请按原精度保存')
  // Preserve the original placement of any external padding. A primary
  // layer info section is word-aligned and Lr16 has four-byte alignment.
  const align = scan.active ? 4 : 2
  const pad = (recordEnd - recordStart - length) & (align - 1)
  const delta = length + pad - (recordEnd - recordStart)
  const head = new Uint8Array(bytes.subarray(0, recordStart + 2))
  const data = view(head)
  data.setUint32(recordStart - 4, length + pad)
  data.setUint32(scan.layerMask + sectionBytes - 4, scan.composite - scan.info + delta)
  return [head, ...headers, ...payloads, new Uint8Array(pad), bytes.subarray(recordEnd, scan.composite)]
}

export function photoshopCopy16(bytes) {
  const s = scanPSD(bytes)
  check(s.depth === 16 && [1, 3, 4, 9].includes(s.mode), '需要 16 位 RGB、灰度、CMYK 或 Lab 文档')
  check(!s.ambiguous && (!s.active || s.active.key === 'Lr16'), '多套或未知图层记录，请按原精度保存')
  dimensions(s.width, s.height)
  const row = 2 * s.width
  check(row * s.height * s.channels <= cap, '展开合成通道超过 512 MiB，请按原精度保存')
  const stats = { samples: 0, changedPlanes: 0, layerSamples: 0, mergedSamples: 0 }
  const section = layers(bytes, s, stats)
  const { list, codec, trailing } = compositePlanes(bytes, s)
  const merged = list.map((plane) => {
    const changed = workingLevels(unpackRows(plane, row, s.height, s.psb), stats, 'mergedSamples')
    return changed ? encodePlane(changed, row, s.height, s.psb, codec) : plane
  })
  if (!stats.changedPlanes) return { bytes, stats }
  const parts = [
    ...(section || [bytes.subarray(0, s.composite)]),
    ...(stats.mergedSamples ? [...assembledPlanes(merged, codec), trailing] : [bytes.subarray(s.composite)]),
  ]
  check(parts.reduce((n, p) => n + p.length, 0) <= cap, '生成的副本超过 512 MiB')
  const output = join(parts)
  const after = scanPSD(output)
  check(
    s.records.length === after.records.length && s.globalKeys.join('/') === after.globalKeys.join('/'),
    '兼容副本图层结构有差异，请按原精度保存',
  )
  return { bytes: output, stats }
}
