// A normal layered RGB PSD is sufficient for editing. Optionally retain
// the whole light file for original extraction or selective EXR rewriting.
import crc32 from 'pako/lib/zlib/crc32.js'
import { resources, replaceResources, signature, view, be32 } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { scanPSD } from './preserve.js'
import { check } from './surface.js'
import { isExr } from './exr-index.js'
import { documentData, storeDocumentData } from './document-data.js'

const magic = signature('PsHF\0PhotoSuper\0')
const owned = (r) => r.standard && r.id >= 4001 && r.id <= 4999 && magic.every((x, i) => r.payload[i] === x)
const crc = (b) => crc32(0, b, b.length, 0) >>> 0
const decoder = new TextDecoder()
export function lightFormat(bytes) {
  if (isExr(bytes)) return 'exr'
  const first = decoder.decode(bytes.subarray(0, 16))
  if (/^#\?(RADIANCE|RGBE)[\r\n]/.test(first)) return 'hdr'
  if (/^P[Ff][ \t\r\n]/.test(first)) return 'pfm'
}
const parameterNames = [
  'part',
  'prefix',
  'level',
  'window',
  'alpha',
  'aux',
  'space',
  'exposure',
  'scale',
  'embed',
]
export function lightSettings(options = {}) {
  const o = Object.fromEntries(
    parameterNames.filter((k) => options[k] !== undefined).map((k) => [k, options[k]]),
  )
  const { part, prefix, level } = o
  check(part === undefined || (Number.isInteger(part) && part >= 0 && part < 128), 'EXR 部分编号无效')
  check(
    prefix === undefined || (typeof prefix === 'string' && prefix.length <= 255 && !prefix.includes('\0')),
    'EXR 通道组名称无效',
  )
  check(
    level === undefined ||
      (Array.isArray(level) &&
        level.length === 2 &&
        level.every((n) => Number.isInteger(n) && n >= 0 && n <= 20)),
    'EXR 图像层级无效',
  )
  for (const [key, values] of Object.entries({
    window: ['data', 'display', 'union'],
    alpha: ['premultiplied', 'straight', 'channel'],
    aux: ['layers', 'skip'],
    space: ['convert', 'numbers'],
    exposure: [true, false],
    scale: [true, false],
    embed: [true, false],
  }))
    check(o[key] === undefined || values.includes(o[key]), 'HDR 导入参数无效 · ' + key)
  return o
}
export function lightSummary(d) {
  const src = d.lightSource
  if (src) return { format: src.format, bytes: src.bytes.length, settings: src.settings, issues: src.issues }
}
export function loadLightSource(d, bytes, scan, warn) {
  if (!scan) return
  try {
    const matches = resources(bytes, scan).filter(owned)
    check(matches.length <= 1, 'HDR 原件记录重复')
    const p = matches[0]?.payload ?? documentData(bytes, scan, 'lightSource'),
      h = magic.length
    if (!p) return
    check(p.length > h + 12 && magic.every((b, i) => p[i] === b) && view(p).getUint32(h) === 1, '无法识别的 HDR 原件版本')
    const size = view(p).getUint32(h + 4),
      body = p.subarray(h + 12)
    check(
      size > 0 && size <= 4096 && size < body.length && crc(body) === view(p).getUint32(h + 8),
      'HDR 原件校验失败',
    )
    const settings = lightSettings(JSON.parse(decoder.decode(body.subarray(0, size))))
    const data = body.subarray(size),
      format = lightFormat(data)
    check(format && settings.embed, 'HDR 原件参数损坏')
    d.lightSource = { format, bytes: data, settings }
  } catch (e) {
    warn('未载入 HDR 原件，原始记录保留 · ' + e.message)
  }
}
export function saveLightSource(d, bytes) {
  const src = d.lightSource
  if (!src?.settings.embed) return bytes
  const scan = scanPSD(bytes)
  const rows = resources(bytes, scan)
  const embedded = rows.find(owned)
  if (embedded) return storeDocumentData(bytes, 'lightSource', embedded.payload)
  const used = new Set(rows.map((r) => r.id))
  let id = 4992
  while (used.has(id) && id >= 4001) id--
  if (id < 4001) {
    id = 4993
    while (used.has(id) && id <= 4999) id++
  }
  check(id >= 4001 && id <= 4999, '没有空闲的 HDR 原件资源位置')
  const config = new TextEncoder().encode(JSON.stringify(lightSettings(src.settings)))
  check(
    bytes.length + config.length + src.bytes.length + 64 <= 512 * 1024 * 1024,
    '嵌入原件会导致 PSD 超过 512 MiB，请关闭嵌入或缩小图像',
  )
  const body = concatBytes([config, src.bytes])
  const record = concatBytes([magic, be32(1), be32(config.length), be32(crc(body)), body])
  return storeDocumentData(replaceResources(bytes, scan, new Map([[id, record]])), 'lightSource', record)
}
