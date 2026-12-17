// A Photoshop plug-in resource lives *inside* the developed PSB. The
// normal RGB document remains readable by applications without this codec.
// Never interpret an arbitrary resource in the plug-in range as a recipe.
import crc32 from 'pako/lib/zlib/crc32.js'
import { be16, be32, resources, signature, view } from './resources.js'
import { check } from './surface.js'
import { rawChanges, rawSettings } from './raw-options.js'

export const originalTag = 4990
const magic = signature('PsRW\0PhotoSuper\0')
const sum = (a) => crc32(0, a, a.length, 0) >>> 0
const cache = new WeakMap()
const checkedName = (value) => {
  check(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= 255 &&
      !/[/\\\x00-\x1f<>:"|?*]/.test(value) &&
      !/^\.*$/.test(value),
    '内嵌原稿名称无效',
  )
  return value
}
export function originalParts(source, o) {
  const { filename, bytes, dcp } = source
  check(
    bytes instanceof Uint8Array && bytes.length >= 32 && bytes.length <= 512 * 1024 * 1024,
    '缺少相机原稿，或原稿超过上限',
  )
  check(
    !dcp || (dcp instanceof Uint8Array && dcp.length > 8 && dcp.length <= 32 * 1024 * 1024),
    'DCP 配置不完整',
  )
  const meta = new TextEncoder().encode(
    JSON.stringify({ filename: checkedName(filename), settings: rawChanges(o) }),
  )
  check(meta.length <= 4 * 1024 * 1024, '显影参数过大')
  const chunks = [meta, bytes, dcp || new Uint8Array()]
  const count = magic.length + 4 + chunks.reduce((n, chunk) => n + 8 + chunk.length, 0) + 4
  return {
    parts: [
      signature('8BIM'),
      be16(originalTag),
      be16(0),
      be32(count),
      magic,
      be32(1),
      ...chunks.flatMap((p) => [be32(p.length), be32(sum(p))]),
      be32(0),
      ...chunks,
      ...(count % 2 ? [Uint8Array.of(0)] : []),
    ],
    seal(bytes, layerMask, offset) {
      view(bytes).setUint32(offset + 12 + magic.length + 4 + 24, sum(bytes.subarray(layerMask)))
    },
  }
}
function unpack(bytes) {
  if (!bytes || bytes.length < 48 || view(bytes).getUint32(0) !== 0x38425053) return
  const v = view(bytes)
  // Only inspect the resource area. No layer data or linked objects need
  // to be expanded just to list an embedded file.
  const section = 30 + v.getUint32(26)
  if (section + 4 > bytes.length) return
  const layerMask = section + 4 + v.getUint32(section)
  if (layerMask + 6 > bytes.length) return
  const found = resources(bytes, { resources: section, layerMask }).filter(
    (r) => r.standard && r.id === originalTag && magic.every((b, i) => r.payload[i] === b),
  )
  if (!found.length) return
  check(found.length === 1, '内嵌 RAW 原稿出现重复记录')
  const p = found[0].payload,
    u = view(p)
  check(p.length >= magic.length + 32 && u.getUint32(magic.length) === 1, '无法识别内嵌 RAW 版本')
  let at = magic.length + 32
  const chunks = []
  for (let i = 0; i < 3; i++) {
    const pos = magic.length + 4 + i * 8,
      n = u.getUint32(pos)
    check(at + n <= p.length && n <= [4, 512, 32][i] * 1024 * 1024, '内嵌 RAW 区段长度无效')
    const data = p.subarray(at, at + n)
    check(sum(data) === u.getUint32(pos + 4), '内嵌 RAW 原稿或显影设置校验失败')
    chunks.push(data)
    at += n
  }
  const [header, raw, dcp] = chunks
  check(at === p.length && raw.length >= 32 && (!dcp.length || dcp.length > 8), '内嵌 RAW 原稿不完整')
  const info = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(header))
  const filename = checkedName(info.filename)
  const settings = rawSettings({ ...info.settings, embedOriginal: true })
  const modified = sum(bytes.subarray(layerMask)) !== u.getUint32(magic.length + 28)
  return { filename, settings, modified, bytes: raw, dcp: dcp.length ? dcp : undefined }
}
export function originalSource(file) {
  const data = file?.data
  if (!data) return
  if (!cache.has(data)) cache.set(data, unpack(data))
  return cache.get(data)
}
export function originalInfo(file) {
  try {
    const source = originalSource(file)
    if (source)
      return {
        filename: source.filename,
        size: source.bytes.length,
        dcp: source.dcp?.length || 0,
        modified: source.modified,
        depth: source.settings.depth,
        profile: source.settings.profile,
        masks: source.settings.masks.length,
      }
  } catch (e) {
    if (e.message.includes('RAW')) return { error: e.message }
  }
}
