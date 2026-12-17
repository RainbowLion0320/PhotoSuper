// A small private resource distinguishes an editable adjustment object from
// an arbitrary Photoshop document with a hidden layer. All image data lives
// in standard layer and linked-file records. A stale marker must never cause
// us to silently throw away edits to the outer previews.
import crc32 from 'pako/lib/zlib/crc32.js'
import { be32, resources, replaceResources, signature, view } from './resources.js'
import { embeddedPayload, linkedRecords } from './linked-data.js'
import { concatBytes } from './channel-bytes.js'
import { scanPSD } from './preserve.js'
import { check } from './surface.js'

const key = 4992
const magic = signature('PsAG\0PhotoSuper\0')
const stale = '兼容副本的预览或源稿已在外部修改。请先导出智能对象原件，打开后分别检查预览和隐藏的调整源稿。'
const hash = (bytes, scan, rows) => {
  let h = crc32(0, bytes, scan.resources, 0)
  for (const r of rows) if (!r.standard || r.id !== key) h = crc32(h, bytes, r.end - r.start, r.start)
  return crc32(h, bytes, bytes.length - scan.layerMask, scan.layerMask) >>> 0
}

export function markAdjustmentObject(bytes) {
  const scan = scanPSD(bytes),
    rows = resources(bytes, scan)
  check(!rows.some((r) => r.standard && r.id === key), '已有同编号插件资源，无法写入兼容副本')
  const mark = concatBytes([magic, be32(1), be32(hash(bytes, scan, rows))])
  return replaceResources(bytes, scan, new Map([[key, mark]]))
}

// Parse only the resource directory for ordinary smart objects. Unwrap one
// level and only a single embedded PSD or PSB. Never resolve a link or use
// paths, offsets or filenames supplied by a custom resource.
export function adjustmentSource(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 40) return
  const v = view(bytes)
  if (v.getUint32(0) !== 0x38425053) return
  const offset = 30 + v.getUint32(26)
  if (offset + 4 > bytes.length) return
  const layerMask = offset + 4 + v.getUint32(offset)
  if (layerMask + 4 > bytes.length) return
  const rows = resources(bytes, { resources: offset, layerMask })
  const tagged = rows.filter((r) => r.standard && r.id === key)
  if (!tagged.some((r) => magic.every((n, i) => n === r.payload[i]))) return
  const payload = tagged[0].payload
  check(
    tagged.length === 1 && payload.length === magic.length + 8 && view(payload).getUint32(magic.length) === 1,
    '兼容副本的标记重复或版本不支持，请先导出原件',
  )
  const scan = scanPSD(bytes)
  check(hash(bytes, scan, rows) === view(payload).getUint32(magic.length + 4), stale)
  const entries = linkedRecords(bytes, scan).byId
  check(entries.size === 1, stale)
  const rec = entries.values().next().value
  const { data } = embeddedPayload(rec)
  const raw = view(data)
  check(
    data.length >= 40 &&
      raw.getUint32(0) === 0x38425053 &&
      [1, 2].includes(raw.getUint16(4)) &&
      [14, 18].every((i) => raw.getUint32(i) === v.getUint32(i)) &&
      raw.getUint32(22) === v.getUint32(22),
    stale,
  )
  return data
}

export function extractAdjustmentSource(file) {
  const data = adjustmentSource(file?.data)
  check(data, '请选择分层兼容副本中的调整智能对象')
  return { data, format: data[5] === 2 ? 'psb' : 'psd' }
}

const summaries = new WeakMap()
export function adjustmentSourceInfo(file) {
  const bytes = file?.data
  if (!bytes) return
  if (!summaries.has(bytes)) {
    let info
    try {
      const source = adjustmentSource(bytes)
      if (source) info = { bytes: source.length, format: source[5] === 2 ? 'psb' : 'psd' }
    } catch {
      // A malformed or externally modified object is still available
      // through normal raw extraction. Never reinterpret it as an edit.
    }
    summaries.set(bytes, info)
  }
  return summaries.get(bytes)
}
