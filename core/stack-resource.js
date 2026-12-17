// Private recipe inside the standard PSD/PSB smart object. A reader without
// this resource still sees a regular image layer and every source layer.
import crc32 from 'pako/lib/zlib/crc32.js'
import { resources, replaceResources, signature, view, be32 } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { scanPSD } from './preserve.js'
import { check } from './surface.js'
import { stackSettings } from './stack-statistics.js'

const tag = 4991,
  magic = signature('PsST\0PhotoSuper\0')
const crc = (b) => crc32(0, b, b.length, 0) >>> 0
const owned = (p) => magic.every((v, i) => p[i] === v)
const cache = new WeakMap()
function resource(b) {
  if (!(b instanceof Uint8Array) || b.length < 40 || view(b).getUint32(0) !== 0x38425053) return
  const section = 30 + view(b).getUint32(26)
  if (section + 4 > b.length) return
  const layerMask = section + 4 + view(b).getUint32(section)
  if (layerMask + 6 > b.length) return
  const rows = resources(b, { resources: section, layerMask }).filter((r) => r.standard && r.id === tag)
  if (!rows.length) return
  if (!rows.some((r) => owned(r.payload))) return
  check(rows.length === 1, '堆栈包含重复的参数记录')
  const p = rows[0].payload
  check(
    p.length > magic.length + 8 && p.length < 65536 && view(p).getUint32(magic.length) === 1,
    '堆栈参数版本不受支持',
  )
  const bytes = p.subarray(magic.length + 8)
  check(crc(bytes) === view(p).getUint32(magic.length + 4), '堆栈参数校验失败')
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const { visible, id, stamp, options } = data
  check(
    Array.isArray(visible) &&
      visible.length > 0 &&
      visible.length <= 4096 &&
      visible.every(Number.isInteger) &&
      Number.isInteger(id) &&
      new Set([id, ...visible]).size === visible.length + 1 &&
      typeof stamp === 'string',
    '堆栈引用不完整',
  )
  const settings = stackSettings(options)
  check(settings.mode !== 'none', '堆栈参数不完整')
  return { visible, id, stamp, settings }
}
function stamp(bytes, scan, id) {
  const matches = scan.records.filter((r) => r.id === id)
  check(matches.length === 1, '找不到唯一的堆栈结果层，请检查智能对象中的图层')
  const r = matches[0]
  return [crc(bytes.subarray(r.start, r.end)), crc(bytes.subarray(r.dataStart, r.dataEnd))].join('-')
}
export function stackRecipe(bytes) {
  if (!bytes) return
  if (!cache.has(bytes)) cache.set(bytes, resource(bytes))
  return cache.get(bytes)
}
export function stackInfo(file) {
  try {
    const a = stackRecipe(file?.data)
    if (a) return { ...a.settings, result: a.id, visible: a.visible, storage: 'layered' }
  } catch {
    return { error: '堆栈参数无法读取，已保留原始数据' }
  }
}
export function separateStack(bytes, recipe) {
  const scan = scanPSD(bytes)
  check(
    stamp(bytes, scan, recipe.id) === recipe.stamp,
    '堆栈结果层已在外部更改，已保留原层。请将源照片另存为新堆栈。',
  )
  return replaceResources(bytes, scan, new Map([[tag, null]]))
}
export function storeStack(bytes, id, visible, options) {
  const scan = scanPSD(bytes)
  check(
    !resources(bytes, scan).some((r) => r.standard && r.id === tag),
    '智能对象含有同编号插件记录，请另存原稿',
  )
  const payload = new TextEncoder().encode(
    JSON.stringify({ options, id, visible, stamp: stamp(bytes, scan, id) }),
  )
  return replaceResources(
    bytes,
    scan,
    new Map([[tag, concatBytes([magic, be32(1), be32(crc(payload)), payload])]]),
  )
}
