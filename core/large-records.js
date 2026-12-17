// Append a patch in original canvas coordinates. The old image resource
// directory, layer records, compressed planes and global tags stay on disk.
import { writePsdUint8Array } from 'ag-psd'
import { check } from './surface.js'
import { be16, be32, unicode, view, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { colorCount } from './merged.js'
import { largeIndex } from './large-index.js'
import { pixelRecord, legacyName } from './large-window.js'
import { replace, fieldLength, growth } from './large-splice.js'
import { readRange, spliceSource } from './large-source.js'
import { scanPSD } from './preserve.js'
import { tagData } from './descriptor-bytes.js'
import { material, uniqueId } from './smart.js'
import { encodedAsset } from './linked-data.js'
const pad = (n, k) => new Uint8Array((k - (n % k)) % k)

function layerBody(s, edits) {
  const n = s.recordEnd - s.recordStart + growth(edits)
  if (s.active) {
    const b = s.active
    const next = s.globalBlocks[s.globalBlocks.indexOf(b) + 1]?.start ?? s.composite
    const gap = Math.min(pad(b.length, 4).length, next - b.end)
    edits.push(replace(b.start + 8, b.data, fieldLength(n, b.large)), replace(b.end, b.end + gap, pad(n, 4)))
  } else {
    const first = s.records.at(-1).dataEnd
    const bodySize = n - (s.infoEnd - first)
    const tail = pad(bodySize, 2)
    edits.push(
      replace(s.info, s.recordStart, fieldLength(bodySize + tail.length, s.psb)),
      replace(first, s.global, tail),
    )
  }
}
function section(s, edits) {
  const n = s.composite - s.info + growth(edits)
  edits.push(replace(s.layerMask, s.info, fieldLength(n, s.psb)))
}
// All offsets refer to the original source, even across PSB 64-bit lengths.
// Update nested sizes before adding composite or image resource edits.
export function replaceLayerRows(s, record, changes) {
  const edits = []
  const stride = s.psb ? 8 : 4
  for (const { channel, edits: spans } of changes) {
    const index = record.channels.indexOf(channel)
    check(
      index >= 0 && spans.every((e) => e.start >= channel.start && e.end <= channel.end),
      '修改范围超出原始图层通道',
    )
    const delta = growth(spans)
    if (delta !== 0) {
      const start = record.fileStart + 20 + index * (stride + 2)
      edits.push(replace(start, start + stride, fieldLength(channel.length + delta, s.psb)))
    }
    for (const span of spans) edits.push(span)
  }
  if (growth(edits)) {
    layerBody(s, edits)
    section(s, edits)
  }
  return edits
}
function validName(name) {
  check(
    typeof name === 'string' && name.trim() && name.length <= 255 && !name.includes('\0'),
    '图层名称应为 1 至 255 个字符',
  )
}
export async function renameLarge(s, index, name, signal) {
  validName(name)
  const r = s.records[index]
  check(r && r.divider !== 3 && !s.ambiguous, '请选择可改名的图层')
  const pos = r.fileStart
  const edits = [replace(pos + r.pascal, pos + r.tags, legacyName(name))]
  const tag = tagData('luni', unicode(name, false))
  const old = r.blocks.filter((k) => k.key === 'luni')
  if (old.length) for (const b of old) edits.push(replace(pos + b.start, pos + b.end, tag))
  else edits.push(replace(pos + r.tags, pos + r.tags, tag))
  edits.push(replace(pos + r.blend + 12, pos + r.mask, be32(r.end - r.mask + growth(edits))))
  layerBody(s, edits)
  section(s, edits)
  const output = spliceSource(s.source, edits)
  const t = await largeIndex(output, signal)
  check(t.records[index].name === name && t.records.length === s.records.length, '更名后回读不一致')
  return { output, index: t, changed: r.name !== name, layer: index }
}

function smartTags(s, patch) {
  const { x, y, width, height, name, embedded, resolution } = patch
  const file = material({
    data: embedded,
    filename: name + (embedded[5] === 2 ? '.psb' : '.psd'),
    canvas: { width, height },
  })
  const placedLayer = {
    id: file.id,
    placed: uniqueId(),
    type: 'raster',
    width,
    height,
    resolution: { value: resolution || 72, units: 'Density' },
    transform: [x, y, x + width, y, x + width, y + height, x, y + height],
  }
  // The library writes both the legacy and modern placement descriptors.
  // Only those tags are used. The layer pixels are native process samples.
  const bytes = writePsdUint8Array({ width: 1, height: 1, children: [{ name, placedLayer }] }, { psb: s.psb })
  const tags = scanPSD(bytes)
    .records[0].blocks.filter((b) => ['PlLd', 'SoLd', 'SoLE'].includes(b.key))
    .map((b) => bytes.subarray(b.start, b.end))
  check(tags.length >= 2, '无法生成智能对象定位记录')
  return { tags, asset: encodedAsset(file) }
}

function storeAsset(s, asset, edits) {
  const old = s.globalBlocks.filter((b) => b.key === 'lnk2')
  check(old.length <= 1, '原稿存在多个嵌入资源区')
  if (old.length) {
    const b = old[0]
    const align = pad(b.length, 4)
    edits.push(
      replace(b.start + 8, b.data, fieldLength(b.length + align.length + asset.length, b.large)),
      replace(b.end, b.end, align, asset),
    )
  } else {
    const missingMask = new Uint8Array(Math.max(0, 4 - (s.globalTags - s.global)))
    edits.push(
      replace(
        s.composite,
        s.composite,
        missingMask,
        signature(s.psb ? '8B64lnk2' : '8BIMlnk2'),
        fieldLength(asset.length, s.psb),
        asset,
      ),
    )
  }
}

async function resourceChanges(s, prepend, added, lastId, signal) {
  const edits = []
  for (const r of s.assets) {
    if (!r.standard) continue
    if (r.id === 1026 || r.id === 1072) {
      const n = r.id === 1026 ? 2 : 1
      check(r.length === n * s.records.length, '图层链接表与记录数不一致')
      const data = new Uint8Array(n * (s.records.length + added))
      if (r.id === 1072) data.fill(1)
      data.set(await readRange(s.source, r.data, r.length, signal), prepend * n)
      edits.push(replace(r.size, r.end, be32(data.length), data, pad(data.length, 2)))
    }
    if (r.id === 1024 && r.length === 2 && prepend) {
      const value = view(await readRange(s.source, r.data, r.length, signal)).getUint16(0)
      if (value < s.records.length) edits.push(replace(r.data, r.end, be16(value + prepend)))
    }
    if (r.id === 1044 && r.length === 4) {
      const seed = view(await readRange(s.source, r.data, 4, signal)).getUint32(0)
      if (lastId >= seed) edits.push(replace(r.data, r.end, be32(lastId + 1)))
    }
  }
  if (edits.length)
    edits.push(
      replace(
        s.resources,
        s.resources + 4,
        fieldLength(s.layerMask - s.resources - 4 + growth(edits), false),
      ),
    )
  return edits
}

export async function appendLayer(s, patch, signal) {
  check(s.records.length && !s.ambiguous, '无法安全定位原始图层表')
  validName(patch.name)
  const psb = s.psb
  const { wrap } = patch
  const added = wrap ? 3 : 1
  check(s.records.length + added <= 32767, '没有足够的图层记录空间')
  const keys = new Set(s.records.map((r) => r.id))
  let next = Math.max(0, ...keys) + 1
  function id() {
    if (next > 0x7fffffff) next = 1
    while (keys.has(next)) next++
    keys.add(next)
    return next++
  }
  const groupId = wrap ? id() : null,
    layerId = id()
  const { tags, asset } = patch.embedded ? smartTags(s, patch) : {}
  const overlay = pixelRecord({ ...patch, id: layerId, psb, tags })
  const last = s.records.at(-1)
  const edits = [
    replace(s.recordStart, s.recordStart + 2, be16((s.hasMergedAlpha ? -1 : 1) * (s.records.length + added))),
  ]
  const headers = [],
    pixels = []
  if (wrap) {
    check(
      !s.records.some((r) => r.keys.some((k) => ['artb', 'artd', 'abdd'].includes(k))),
      '画板文件请保持底图的透明区域',
    )
    const empty = new Uint8Array()
    const args = { ...patch, psb, planes: Array(colorCount(s.mode)).fill(empty), alpha: empty }
    const start = pixelRecord({ ...args, name: '</Layer group>', mask: null, divider: 3 })
    const group = pixelRecord({
      ...args,
      name: '原稿',
      mask: patch.inverse,
      defaultColor: 255,
      divider: 1,
      id: groupId,
    })
    const first = s.records[0]
    edits.push(replace(first.fileStart, first.fileStart, start.header))
    headers.push(group.header)
    pixels.push(...group.pixels)
    headers.push(overlay.header, ...start.pixels)
  } else headers.push(overlay.header)
  pixels.push(...overlay.pixels)
  edits.push(replace(last.fileEnd, last.fileEnd, ...headers), replace(last.dataEnd, last.dataEnd, ...pixels))
  layerBody(s, edits)
  if (asset) storeAsset(s, asset, edits)
  section(s, edits)
  edits.push(...(await resourceChanges(s, wrap ? 1 : 0, added, layerId, signal)))
  return { edits, layerId, added }
}
