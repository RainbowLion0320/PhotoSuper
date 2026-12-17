// The global lnk* records are independent of each layer's SoLd/SoLE tag.
// Walk length-delimited records. Untouched assets are never re-encoded.
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { be32, signature, unicode, view } from './resources.js'
import { float64, descriptorField, readDescriptor, patchDescriptor, tagData } from './descriptor-bytes.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'

const tags = ['lnk2', 'lnkD', 'lnk3', 'lnkE']
const ascii = (bytes, p, n) => String.fromCharCode(...bytes.subarray(p, p + n))
const length64 = (n) => join([be32(0), be32(n)])
const round = (n) => Math.ceil(n / 4) * 4
export function linkedRecords(bytes, scan = scanPSD(bytes)) {
  const byId = new Map(),
    blocks = new Map()
  const v = view(bytes)
  for (const block of scan.globalBlocks)
    if (tags.includes(block.key)) {
      check(!blocks.has(block.key), '嵌入图像资源区重复')
      const records = []
      let pos = block.data
      while (pos + 8 < block.end) {
        const n = v.getUint32(pos + 4)
        const start = pos + 8,
          end = start + n,
          finish = Math.min(block.end, start + round(n))
        check(!v.getUint32(pos) && n >= 9 && end <= block.end, '智能对象资源长度不正确')
        const kind = ascii(bytes, start, 4),
          version = v.getUint32(start + 4)
        const len = bytes[start + 8]
        check(start + 9 + len <= end, '智能对象 ID 越界')
        const id = ascii(bytes, start + 9, len)
        check(!byId.has(id), '智能对象资源标识重复')
        const rec = {
          id,
          kind,
          version,
          key: block.key,
          raw: bytes.subarray(pos, finish),
          body: bytes.subarray(start, end),
        }
        byId.set(id, rec)
        records.push(rec)
        pos = finish
      }
      check(!bytes.subarray(pos, block.end).some((v) => v !== 0), '智能对象资源尾部未识别')
      blocks.set(block.key, { block, records })
    }
  return { byId, blocks }
}
function segment(body) {
  return join([length64(body.length), body, new Uint8Array(round(body.length) - body.length)])
}
function externalDescriptor(link) {
  const items = [descriptorField('descVersion', 'long', be32(2))]
  for (const [key, val] of [
    ['Nm  ', link.name],
    ['fullPath', link.fullPath],
    ['originalPath', link.originalPath],
    ['relPath', link.relativePath],
  ])
    if (val) items.push(descriptorField(key, 'TEXT', unicode(val)))
  return join([be32(16), unicode(''), be32(16), signature('ExternalFileLink'), be32(items.length), ...items])
}
// liFE stores months as 1..12. Reading the raw fields also recovers end-
// of-month dates that have already rolled over in a zero-based Date parser.
export function readLinkTimes(files, bytes, scan) {
  if (!scan || !files.some((f) => f.linkedFile)) return
  let records
  try { records = linkedRecords(bytes, scan).byId } catch { return }
  for (const file of files) {
    const rec = records.get(file.id)
    if (rec?.kind !== 'liFE' || rec.version < 4) continue
    try {
      const data = rec.body, v = view(data), name = 9 + data[8]
      let offset = name + 4 + 2 * v.getUint32(name) + 16
      if (data[offset++]) offset = readDescriptor(data, offset).end
      const start = readDescriptor(data, offset).end
      const year = v.getUint32(start), month = data[start + 4], day = data[start + 5]
      const hour = data[start + 6], minute = data[start + 7], seconds = v.getFloat64(start + 8)
      if (year < 100 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31 ||
        hour > 23 || minute > 59 || !(seconds >= 0 && seconds < 60)) continue
      const date = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, Math.round(seconds * 1000)))
      file.time = date.toISOString()
    } catch { /* Unfamiliar descriptors remain opaque in the original bytes. */ }
  }
}
function fileDate(value) {
  const date = new Date(value ?? 0)
  check(Number.isFinite(date.getTime()), '链接时间无效')
  return join([
    be32(date.getUTCFullYear()),
    Uint8Array.of(date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes()),
    float64(date.getUTCSeconds() + date.getUTCMilliseconds() / 1000),
  ])
}
// Repack an existing external source without down-converting a Photoshop
// v5..7 link to v4. Preserve comp selection, Adobe metadata and trailing
// private fields. Absolute paths and Mac aliases belong to the old machine.
function movedLink(file, rec) {
  const data = rec.body, v = view(data)
  const name = 9 + data[8], after = name + 4 + 2 * v.getUint32(name)
  let offset = after + 16
  if (data[offset++]) offset = readDescriptor(data, offset).end
  const descriptor = readDescriptor(data, offset)
  const tail = descriptor.end + 24
  check(tail <= data.length, '链接文件描述不完整')
  const newText = (k) => descriptorField(k, 'TEXT', unicode(file.name))
  const link = patchDescriptor(descriptor, new Map([
    ['Nm  ', newText('Nm  ')], ['originalPath', newText('originalPath')], ['relPath', newText('relPath')],
    ['fullPath', null], ['alis', null],
  ]))
  return segment(join([
    data.subarray(0, name), unicode(file.name), data.subarray(after, offset), link,
    fileDate(file.time), length64(file.linkedFile.fileSize), data.subarray(tail),
  ]))
}
export function embeddedPayload(rec) {
  check(rec?.kind === 'liFD', '此记录没有内嵌智能对象原件')
  const old = rec.body,
    v = view(old),
    p = 9 + old[8]
  const size = p + 4 + v.getUint32(p) * 2 + 8
  check(v.getUint32(size) === 0, '智能对象容量超过上限')
  const start = old[size + 8] ? readDescriptor(old, size + 9).end : size + 9
  const end = start + v.getUint32(size + 4)
  check(end <= old.length, '智能对象内容越界')
  return { descriptor: old.subarray(size + 8, start), data: old.subarray(start, end), tail: old.subarray(end) }
}
export function encodedAsset(file, source) {
  const { name, id, linkedFile: link, data } = file
  if (file.relocated && link && source?.kind === 'liFE' && source.version >= 4)
    return movedLink(file, source)
  check(id && id.length <= 255 && name && name.length <= 4096, '智能对象缺少名称或标识')
  const pascal = join([Uint8Array.of(id.length), signature(id)])
  if (source && file.cloneAsset) {
    // Preserve unknown extension fields, including the tail of version 8.
    const b = source.body
    return segment(join([b.subarray(0, 8), pascal, b.subarray(9 + b[8])]))
  }
  check(link || data?.length, '缺少智能对象内容')
  const old = !link && source?.kind === 'liFD' ? embeddedPayload(source) : null
  const version = old ? source.version : link ? 4 : 7
  const header = join([
    signature(link ? 'liFE' : 'liFD'),
    be32(version),
    pascal,
    unicode(name),
    signature(((file.type || '') + '    ').slice(0, 4)),
    signature(((file.creator || '') + '\0\0\0\0').slice(0, 4)),
    length64(link ? 0 : data.length),
  ])
  const parts = [header, old?.descriptor ?? Uint8Array.of(0)]
  if (link) parts.push(externalDescriptor(link), fileDate(file.time), length64(link.fileSize))
  else parts.push(data, old?.tail ?? join([unicode(''), float64(0), Uint8Array.of(0)]))
  return segment(join(parts))
}
export function saveAssets(d, bytes) {
  if (!d.assetsChanged) return bytes
  const scan = scanPSD(bytes),
    { byId, blocks } = linkedRecords(bytes, scan)
  const ids = new Map((d.assets || []).map((f) => [f.id, f]))
  const old = new Map((d.originalAssets || []).map((f) => [f.id, f]))
  check(ids.size === d.assets.length, '智能对象标识冲突')
  const groups = new Map(),
    modified = new Set()
  function add(k, b, change = true) {
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(b)
    if (change) modified.add(k)
  }
  for (const [id, rec] of byId) {
    const f = ids.get(id)
    if (!old.has(id)) {
      check(!f, '无法对应同名智能对象资源')
      add(rec.key, rec.raw, false)
    } else if (f === old.get(id)) add(rec.key, rec.raw, false)
    else if (f && !!f.linkedFile === (rec.key === 'lnkE')) {
      add(rec.key, encodedAsset(f, rec))
    } else modified.add(rec.key)
    if (f && !!f.linkedFile === (rec.key === 'lnkE')) ids.delete(id)
  }
  for (const f of ids.values()) {
    const key = f.linkedFile ? 'lnkE' : 'lnk2'
    add(key, encodedAsset(f, (f.cloneAsset && f.carriedAsset) || byId.get(f.cloneAsset)))
  }
  const patches = new Map()
  for (const key of modified) {
    const block = blocks.get(key)?.block
    const records = groups.get(key) || []
    const large = block ? block.data - block.start === 16 : scan.psb
    patches.set(key, records.length ? tagData(key, join(records), { global: true, large }) : null)
  }
  return replaceGlobalBlocks(bytes, patches)
}
export function assetById(doc, id) {
  return doc.assets?.find((f) => f.id === id)
}
export function putAsset(doc, file) {
  const index = (doc.assets || []).findIndex((f) => f.id === file.id)
  const list = [...(doc.assets || [])]
  if (index === -1) list.push(file)
  else list[index] = file
  doc.assets = list
  doc.assetsChanged = true
}
export function pruneAssets(d, removed, remaining) {
  const candidates = new Set(removed.map((l) => l.placedLayer?.id).filter(Boolean))
  for (const l of remaining) candidates.delete(l.placedLayer?.id)
  if (!candidates.size || !d.assets?.length) return
  d.assets = d.assets.filter((f) => !candidates.has(f.id))
  d.assetsChanged = true
}
export function extractAsset(d, l) {
  check(l.placedLayer, '请选择智能对象')
  const file = assetById(d, l.placedLayer.id)
  check(
    file?.data?.length,
    file?.linkedFile ? '此对象链接到外部文件，请先指定文件或嵌入内容。' : '未找到嵌入数据',
  )
  return file
}
export function verifyAssets(d, reopened) {
  if (!d.assets?.length && !reopened.assets?.length) return
  check(d.assets?.length === reopened.assets?.length, '保存前回读发现智能对象数量变化')
  const files = new Map(reopened.assets.map((f) => [f.id, f]))
  for (const f of d.assets) {
    const g = files.get(f.id)
    check(
      g && g.name === f.name && !!g.linkedFile === !!f.linkedFile && g.data?.length === f.data?.length,
      '智能对象元数据或数据长度改变',
    )
    if (f.linkedFile)
      check(
        f.linkedFile.relativePath === g.linkedFile.relativePath &&
          f.linkedFile.fileSize === g.linkedFile.fileSize,
        '智能对象链接目标变化',
      )
    if (f.data)
      for (let i = 0; i < f.data.length; i++)
        if (f.data[i] !== g.data[i]) throw Error('智能对象内容读回与写入前不一致')
  }
}
