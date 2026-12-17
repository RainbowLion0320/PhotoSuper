import { profiles } from '#color-bundle'
import { check } from './surface.js'
import { validateProfile } from './color-engine.js'

export const maxProfileSize = 16 * 1024 * 1024
const spaces = { 'RGB ': 3, CMYK: 4, GRAY: 1, 'Lab ': 3 }
const modeOf = { 'RGB ': 'RGB', CMYK: 'CMYK', GRAY: 'Grayscale', 'Lab ': 'Lab' }
const text = (bytes, start, size = 4) => String.fromCharCode(...bytes.subarray(start, start + size))
const clean = (s) =>
  s
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 240)
const classes = { scnr: '输入', mntr: '显示', prtr: '输出', spac: '色彩空间' }
function description(data) {
  if (!data || data.length < 12) return ''
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u32 = (i) => view.getUint32(i)
  const type = text(data, 0)
  if (type === 'desc' || type === 'text') {
    const start = type === 'text' ? 8 : 12
    const length = type === 'text' ? data.length : u32(8)
    // ICC v2 textDescriptionType can carry a legacy localized byte
    // string followed by a Unicode record. Photoshop writes both in
    // linear RGB files. The second record is counted in UTF-16 units.
    const end = start + length
    if (type === 'desc' && end + 8 <= data.length) {
      const units = u32(end + 4)
      const offset = end + 8
      if (units && offset + 2 * units <= data.length) {
        const title = clean(
          new TextDecoder('utf-16be').decode(data.subarray(offset, offset + Math.min(512, 2 * units))),
        )
        if (title && !title.includes('\ufffd')) return title
      }
    }
    return clean(text(data, start, Math.min(length, 256)))
  }
  if (type !== 'mluc' || data.length < 16) return ''
  const count = u32(8),
    stride = u32(12)
  if (count > 1024 || stride < 12 || 16 + stride * count > data.length) return ''
  let chosen = '',
    priority = -1
  for (let i = 0; i < count; i++) {
    const p = 16 + stride * i,
      locale = text(data, p, 2)
    const rank = locale === 'zh' ? 3 : locale === 'en' ? 2 : 1
    const length = u32(p + 4),
      offset = u32(p + 8)
    if (rank <= priority || length % 2 !== 0 || offset + length > data.length) continue
    const value = clean(
      new TextDecoder('utf-16be').decode(data.subarray(offset, offset + Math.min(length, 512))),
    )
    if (value) {
      chosen = value
      priority = rank
    }
  }
  return chosen
}
export function profileTags(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const size = v.getUint32(0)
  const count = v.getUint32(128)
  check(count > 0 && count <= 4096 && 132 + count * 12 <= size, 'ICC 标签表越界')
  const tags = new Map()
  for (let i = 0; i < count; i++) {
    const pos = 132 + i * 12,
      sig = text(bytes, pos),
      start = v.getUint32(pos + 4),
      len = v.getUint32(pos + 8)
    check(start >= 132 + count * 12 && len >= 8 && start + len <= size, 'ICC 标签长度或偏移无效')
    check(!tags.has(sig), 'ICC 标签重复')
    tags.set(sig, bytes.subarray(start, start + len))
  }
  return tags
}
function parse(bytes, lookup = false) {
  check(
    bytes instanceof Uint8Array && bytes.length >= 132 && bytes.length <= maxProfileSize,
    'ICC 文件大小应在 132 字节与 16 MiB 之间',
  )
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const size = v.getUint32(0)
  check(size >= 132 && size <= bytes.length && text(bytes, 36) === 'acsp', 'ICC 文件头无效或数据不完整')
  const major = bytes[8],
    device = text(bytes, 12),
    space = text(bytes, 16),
    pcs = text(bytes, 20)
  check([2, 4].includes(major), '当前支持 ICC v2 和 v4')
  check(
    lookup
      ? (device === 'link' && Object.hasOwn(spaces, space) && space === pcs) ||
          (device === 'abst' && ['Lab ', 'XYZ '].includes(space) && ['Lab ', 'XYZ '].includes(pcs))
      : Object.hasOwn(spaces, space) && Object.hasOwn(classes, device) && ['XYZ ', 'Lab '].includes(pcs),
    'ICC 配置文件的颜色空间或设备类型不支持',
  )
  const tags = profileTags(bytes)
  const name = description(tags.get('desc')) || space.trim() + ' ICC'
  const matrix =
    space === 'RGB ' && ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'].every((tag) => tags.has(tag))
  const gray = space === 'GRAY' && tags.has('kTRC')
  const version = major + '.' + (bytes[9] >> 4) + '.' + (bytes[9] & 15)
  return {
    bytes: bytes.subarray(0, size),
    name,
    version,
    device,
    mode: modeOf[space],
    space,
    pcs: pcs.trim(),
    channels: spaces[space] ?? 3,
    matrix,
    canInput: matrix || gray || tags.has('A2B0') || tags.has('D2B0'),
    canOutput: matrix || gray || tags.has('B2A0') || tags.has('B2D0'),
  }
}
const library = new Map(profiles.map(([id, title, bytes]) => [id, { ...parse(bytes), id, title }]))
export function sameProfile(a, b) {
  if (a === b || (!a && !b)) return true
  if (!a || !b || a.bytes.length !== b.bytes.length) return false
  return a.bytes.every((v, i) => v === b.bytes[i])
}
export function lookupProfile(data) {
  const p = parse(new Uint8Array(data), true)
  check(p.canInput, 'ICC 查找表缺少正向转换标签')
  return validateProfile(p)
}
export function iccFile(data) {
  const p = parse(new Uint8Array(data))
  for (const builtin of library.values()) if (sameProfile(p, builtin)) return builtin
  return validateProfile(p)
}
export function profileOf(id) {
  const item = library.get(id)
  check(item, '未找到 ICC 配置文件 ' + id)
  return item
}
// A session space describes the color of untagged plates, never the
// metadata to write. File encoders must still consult doc.profile only.
export function renderProfile(doc) {
  return doc?.profile ?? (doc?.mode === 'CMYK' ? doc.workingProfile : undefined)
}
export function checkWorkingProfile(doc, profile) {
  check(doc.mode === 'CMYK', '临时印刷工作空间只适用于 CMYK 文档')
  check(!doc.profile && !doc.profileIssue && !doc.profileProtected, '文档已有 ICC 记录，请使用指定配置文件')
  if (profile)
    check(
      profile.mode === 'CMYK' && profile.canInput && profile.canOutput,
      '请选择同时支持输入和输出的 CMYK 印刷配置',
    )
}
// Only select a profile for newly rendered data. Imported files, including
// intentionally untagged files and explicit assignments, keep their records.
export function sceneProfile(profile, depth) {
  return depth === 32 && profile?.id === 'srgb' ? profileOf('linear-srgb') : profile
}
export function profileDetails(profile) {
  if (!profile) return null
  const { bytes, ...info } = profile
  return { ...info, size: bytes.length, title: profile.title || profile.name }
}
export function profileList() {
  return Array.from(library.values(), profileDetails)
}
export function fallbackProfile(mode) {
  if (mode === 'RGB' || mode === 'Indexed') return profileOf('srgb')
  if (mode === 'Grayscale' || mode === 'Duotone') return profileOf('sgray')
  if (mode === 'CMYK') return profileOf('cmyk-view')
}
