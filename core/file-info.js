import { check } from './surface.js'
import { resources, replaceResources, view } from './resources.js'
import {
  infoFields,
  infoPages,
  privacyGroups,
  fieldValues,
  languageValues,
  validateMetadata,
} from './info-fields.js'
import { patchXmp, parseXmp } from './info-xmp.js'
import { parseIptc, patchIptc, hex, iptcDigest, equalBytes } from './info-iptc.js'
import { parseExif, patchExif } from './info-exif.js'
import { profileXmp } from './color-record.js'

const allowed = new Set([1028, 1033, 1034, 1035, 1036, 1058, 1059, 1060, 1061])
const baseCache = new WeakMap()
const scope = (bytes) => {
  const v = view(bytes),
    resources = 30 + v.getUint32(26),
    layerMask = resources + 4 + v.getUint32(resources)
  check(layerMask <= bytes.length, '图像资源范围无效')
  return { resources, layerMask }
}
function original(bytes) {
  if (!baseCache.has(bytes)) {
    const records = new Map(),
      duplicates = new Set()
    for (const r of resources(bytes, scope(bytes))) {
      if (!r.standard || !allowed.has(r.id)) continue
      if (records.has(r.id)) duplicates.add(r.id)
      else records.set(r.id, r.payload)
    }
    baseCache.set(bytes, { records, duplicates })
  }
  return baseCache.get(bytes)
}
export function metadataRecords(d) {
  const list = new Map(d.original ? original(d.original).records : d.metadataSource)
  if (!d.original && d.xmpPacket) list.set(1060, new TextEncoder().encode(d.xmpPacket))
  for (const [id, data] of d.metadataEdits || [])
    if (data == null) list.delete(id)
    else list.set(id, data)
  return list
}
export function describeMetadata(d) {
  try {
    const list = metadataRecords(d)
    if (!list.size && !d.metadataEdits?.size) return
    return {
      xmp: list.get(1060)?.length || 0,
      iptc: list.get(1028)?.length || 0,
      exif: (list.get(1058)?.length || 0) + (list.get(1059)?.length || 0),
      thumbnails: Number(list.has(1033)) + Number(list.has(1036)),
      edited: !!d.metadataEdits?.size,
      warnings: d.metadataWarnings?.length ? d.metadataWarnings : undefined,
    }
  } catch {
    return { protected: true }
  }
}
function matching(k, a, b, source) {
  if (k === 'authors' && (source === 'EXIF' || source === 'EXIF3') && b?.length === 1) return a?.[0] === b[0]
  if (k === 'created' && typeof a === 'string' && typeof b === 'string') {
    const normalize = (s) =>
      s
        .replace(/(T\d\d:\d\d)(?=Z|[+-]|$)/, '$1:00')
        .replace(/\.0+(?=Z|[+-]|$)/, '')
        .replace(/Z$/, '+00:00')
    return normalize(a) === normalize(b)
  }
  return JSON.stringify(a) === JSON.stringify(b)
}
function read(d) {
  const records = metadataRecords(d),
    warnings = [...(d.metadataWarnings || [])],
    invalid = new Map()
  const duplicates = d.original ? original(d.original).duplicates : new Set()
  if (duplicates.size) warnings.push('存在重复资源，保留原始记录 · ' + [...duplicates].join(', '))
  function decode(id, fn) {
    if (!records.has(id)) return
    try {
      return fn(records.get(id))
    } catch (e) {
      const message = '无法解读资源 ' + id + ' · ' + String(e.message).slice(0, 180)
      invalid.set(id, message)
      warnings.push(message)
    }
  }
  const xmp = decode(1060, parseXmp),
    iptc = decode(1028, parseIptc),
    exif = decode(1058, parseExif),
    other = decode(1059, parseExif)
  const legacy = {}
  if (records.get(1034)?.length) legacy.marked = !!records.get(1034)[0]
  if (records.get(1035)?.length)
    legacy.rightsUrl = new TextDecoder().decode(records.get(1035).subarray(0, 65535)).replace(/\0+$/, '')
  let digest
  if (iptc) {
    const bytes = iptcDigest(records.get(1028))
    digest = !records.has(1061) ? 'missing' : equalBytes(bytes, records.get(1061)) ? 'match' : 'mismatch'
    if (digest === 'mismatch' || (xmp?.digest && xmp.digest.toUpperCase() !== hex(bytes)))
      warnings.push('旧 IPTC 摘要不一致，可能已在其他应用中修改')
  }
  const sources = {
    XMP: xmp?.fields,
    IPTC: iptc?.fields,
    Photoshop: legacy,
    EXIF: exif?.fields,
    EXIF3: other?.fields,
  }
  const fields = {},
    origins = {},
    conflicts = []
  for (const [source, row] of Object.entries(sources))
    for (const [k, v] of Object.entries(row || {})) {
      if (!Object.hasOwn(fields, k)) {
        fields[k] = v
        origins[k] = source
      } else if (!matching(k, fields[k], v, source))
        conflicts.push({ field: k, primary: origins[k], other: source })
    }
  for (const item of [xmp, iptc, exif, other]) if (item) warnings.push(...item.warnings.slice(0, 12))
  if (conflicts.length)
    warnings.push(
      '不同来源的 ' +
        new Set(conflicts.map((c) => c.field)).size +
        ' 个字段有差异，优先显示 XMP，未修改的字段保留各自记录',
    )
  const location = [xmp, exif, other].find((item) => item?.gps)?.gps
  for (const item of [exif, other]) {
    if (
      item?.gps &&
      location &&
      ['latitude', 'longitude'].some((k) => Math.abs(location[k] - item.gps[k]) > 1e-5)
    )
      warnings.push('不同位置记录的经纬度不一致')
  }
  if (xmp?.foreignSubject) warnings.push('XMP 还包含独立主题，未合并到当前文件信息')
  return {
    xmp,
    iptc,
    exif,
    other,
    warnings: [...new Set(warnings)],
    invalid,
    duplicates,
    records,
    sources,
    fields,
    origins,
    conflicts,
    digest,
    location,
  }
}
export function fileInfo(d, { gps = false, details = false, raw = false } = {}) {
  const a = read(d)
  return {
    fields: a.fields,
    localized: a.xmp?.localized || {},
    origins: a.origins,
    camera: { ...a.xmp?.camera, ...a.other?.camera, ...a.exif?.camera },
    gps: gps ? a.location : undefined,
    hasGps: !!(a.xmp?.hasGps || a.exif?.hasGps || a.other?.hasGps),
    history: a.xmp?.history || 0,
    thumbnail: !!(a.exif?.thumbnail || a.other?.thumbnail || a.records.has(1033) || a.records.has(1036)),
    iptcEncoding: a.iptc?.encoding,
    digest: a.digest,
    conflicts: a.conflicts,
    warnings: a.warnings,
    resources: Object.fromEntries([...a.records].map(([id, v]) => [id, v.length])),
    sources: details ? a.sources : undefined,
    xml: raw ? a.xmp?.xml : undefined,
  }
}
const groupKeys = (key) => infoPages[key][1].split(' ')
const words = (base, add, remove) => {
  const gone = new Set(remove || [])
  return [...new Set([...(base || []), ...(add || [])].filter((s) => s && !gone.has(s)))]
}
const knownLegacy = (id) => infoFields[id]?.[3]
const own = (obj, k) => Object.hasOwn(obj, k)
function prepare(d, input) {
  const op = validateMetadata(input),
    policy = op.legacy || 'auto'
  const a = read(d),
    warnings = [],
    changes = new Map()
  const remove = new Set(op.remove)
  const all = remove.has('all')
  if (all) for (const k of Object.keys(privacyGroups)) remove.add(k)
  if (remove.has('location') || remove.has('exif') || op.gps === null) remove.add('gps')
  const fields = {},
    localized = op.localized || {}
  if (remove.has('contact')) for (const k of groupKeys('contact')) fields[k] = null
  if (remove.has('location'))
    for (const k of ['location', 'city', 'state', 'country', 'countryCode']) fields[k] = null
  for (const [k, v] of Object.entries(op.fields || {}))
    fields[k] = v === '' || (Array.isArray(v) && v.length === 0) ? null : v
  if (op.appendKeywords?.length || op.removeKeywords?.length) {
    const base = own(fields, 'keywords') ? fields.keywords : all ? [] : a.fields.keywords
    const list = words(base, op.appendKeywords, op.removeKeywords)
    fields.keywords = list.length ? list : null
  }
  const mirrors = { ...fields }
  for (const [k, langs] of Object.entries(localized))
    for (const [lang, v] of Object.entries(langs)) {
      if (lang.toLowerCase() === 'x-default') mirrors[k] = v || null
    }
  if (policy === 'preserve') for (const k of Object.keys(mirrors)) if (mirrors[k] != null) delete mirrors[k]
  function replace(id, value) {
    if (value === undefined) return
    if (equalBytes(a.records.get(id), value)) changes.delete(id)
    else changes.set(id, value)
  }
  function safe(id) {
    check(!a.invalid.has(id), a.invalid.get(id) + '。请先明确移除该记录，或选择保留旧格式')
  }
  if (remove.has('thumbnails')) for (const id of [1033, 1036]) replace(id, null)
  if (all) for (const id of [1034, 1035]) replace(id, null)
  if ('marked' in fields) replace(1034, fields.marked == null ? null : Uint8Array.of(Number(fields.marked)))
  if ('rightsUrl' in fields)
    replace(1035, fields.rightsUrl ? new TextEncoder().encode(fields.rightsUrl) : null)
  let digest
  if (remove.has('iptc')) {
    replace(1028, null)
    replace(1061, null)
    digest = null
  } else if (Object.keys(mirrors).some(knownLegacy) || remove.has('location') || remove.has('contact')) {
    safe(1028)
    const fresh = patchIptc(a.iptc, mirrors, policy, warnings, remove)
    if (fresh) {
      const hash = iptcDigest(fresh)
      replace(1028, fresh)
      replace(1061, hash)
      digest = hex(hash)
    }
  }
  if (remove.has('exif')) {
    replace(1058, null)
    replace(1059, null)
  } else if (
    op.gps ||
    remove.has('gps') ||
    remove.has('thumbnails') ||
    ['rights', 'authors', 'description'].some((k) => k in mirrors)
  ) {
    for (const id of [1058, 1059]) {
      if (!a.records.has(id) && !(id === 1058 && op.gps && !a.records.has(1059))) continue
      safe(id)
      const existing = id === 1058 ? a.exif : a.other
      // Adding coordinates can introduce the first EXIF record into a
      // document whose author list was written several edits earlier.
      const byline = !own(fields, 'authors') && !remove.has('xmp') && a.xmp?.fields.authors
      const addLead = op.gps && policy === 'auto' && !existing?.root.raw(315) && byline?.length > 1
      const result = patchExif(existing, {
        photoshop: true,
        values: addLead ? { ...mirrors, authors: byline } : mirrors,
        gps: op.gps,
        remove,
        policy,
        warnings,
      })
      replace(id, result)
    }
  }
  if (
    policy === 'preserve' &&
    !remove.has('exif') &&
    (op.gps || a.exif || a.other) &&
    (own(fields, 'authors') ? fields.authors : !remove.has('xmp') && a.xmp?.fields.authors)?.length > 1 &&
    !(a.exif || a.other)?.fields.authors
  )
    warnings.push(
      '保留旧格式会让 EXIF 署名留空，Photoshop 重存时可能丢失第二位作者。可改用自动同步并重新写入署名',
    )
  const source = remove.has('xmp') ? null : a.xmp
  if (remove.has('xmp')) replace(1060, null)
  if (
    Object.keys(fields).length ||
    Object.keys(localized).length ||
    op.gps ||
    digest !== undefined ||
    remove.size
  ) {
    if (!remove.has('xmp')) safe(1060)
    if (
      source?.foreignSubject &&
      [...remove].some((k) => ['history', 'gps', 'location', 'contact', 'exif'].includes(k))
    )
      throw Error('XMP 包含独立主题，无法确认清除范围，请改为移除整个 XMP 数据包')
    const result = patchXmp(source, {
      fields,
      localized,
      remove,
      gps: op.gps,
      digest,
      protectLanguages: true,
    })
    if (result) replace(1060, result)
  }
  for (const id of changes.keys()) check(!a.duplicates.has(id), '存在重复资源，不能安全地改写 · ' + id)
  const edits = new Map(d.metadataEdits)
  for (const [id, data] of changes) edits.set(id, data)
  return { changes, edits, warnings: [...new Set(warnings)] }
}
export function editMetadata(d, input) {
  const { changes, edits, warnings } = prepare(d, input)
  if (changes.size) {
    d.metadataEdits = edits
    d.metadataWarnings = warnings
    d.dirty = true
  }
}
export function saveFileInfo(d, bytes) {
  if (!d.metadataEdits?.size && !d.metadataSource?.size) return bytes
  return replaceResources(
    bytes,
    scope(bytes),
    new Map([...((!d.original && d.metadataSource) || []), ...(d.metadataEdits || [])]),
  )
}
export function verifyMetadata(d, reopened) {
  if (!d.metadataEdits?.size && !d.metadataSource?.size) return
  const records = metadataRecords(reopened)
  for (let [id, value] of new Map([
    ...((!d.original && d.metadataSource) || []),
    ...(d.metadataEdits || []),
  ])) {
    if (id === 1060 && d.profileChanged && value) value = profileXmp(value, d.profile?.name) ?? value
    check(equalBytes(value, records.get(id)), '文件简介回读不一致 · ' + id)
  }
}
export function metadataCatalog() {
  return Object.fromEntries(
    Object.entries(infoFields).map(([k, [label, tag, type, iim, max]]) => [
      k,
      { label, tag, type, iim, maxBytes: max },
    ]),
  )
}
export function templateEdit(bytes, { gps = false } = {}) {
  const data = parseXmp(bytes)
  const fields = fieldValues.parse(data.fields),
    localized = languageValues.parse(data.localized)
  return validateMetadata({
    op: 'metadata',
    fields,
    localized,
    ...(gps && data.gps ? { gps: data.gps } : {}),
  })
}
export function exportInfo(d, format = 'template') {
  if (format === 'packet') {
    const data = metadataRecords(d).get(1060)
    check(data, '没有 XMP 原始记录')
    return data
  }
  check(format === 'template' || format === 'rights', '请选择 template、rights 或 packet')
  const info = fileInfo(d)
  const keys =
    format === 'rights' ? [...groupKeys('rights'), 'authors', 'authorTitle'] : Object.keys(infoFields)
  const select = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k)))
  const fields = fieldValues.parse(select(info.fields)),
    localized = languageValues.parse(select(info.localized))
  const bytes = patchXmp(null, { fields, localized })
  check(bytes, '没有可导出的文件简介字段')
  return bytes
}
