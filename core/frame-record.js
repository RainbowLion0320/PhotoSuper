// Plug-in records are identified by their payload signatures. "Save for
// Web" may occupy earlier slots. Retain unknown entries in mani and mfri.
import { resources, replaceResources, view, be32 } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { check } from './surface.js'
import { readDescriptor, patchDescriptor } from './descriptor-bytes.js'
import { descriptorRows, descriptorList, descriptorLike } from './layer-metadata.js'
import { scanPSD } from './preserve.js'

const code = (b, i = 0) => String.fromCharCode(...b.subarray(i, i + 4))
export function frameResources(bytes, scan) {
  const used = new Set(),
    result = {}
  for (const r of resources(bytes, scan)) {
    if (!r.standard || r.id < 4000 || r.id >= 5000) continue
    used.add(r.id)
    const k = code(r.payload)
    if (!['mani', 'mfri'].includes(k)) continue
    check(!result[k], '帧动画资源重复')
    result[k] = r
  }
  result.allocate = () => {
    for (let id = 4000; id < 5000; id++)
      if (!used.has(id)) {
        used.add(id)
        return id
      }
    throw Error('原稿的插件资源编号已满')
  }
  return result
}
function section(bytes) {
  const v = view(bytes)
  check(code(bytes, 4) === 'IRFR', '不支持的动画资源格式')
  const end = 12 + v.getUint32(8)
  check(end <= bytes.length, '帧动画资源越界')
  let match
  for (let i = 12; i < end; ) {
    check(i + 12 <= end && code(bytes, i) === '8BIM', '动画区段头不完整')
    const start = i + 12,
      stop = start + v.getUint32(i + 8)
    check(stop <= end, '动画区段长度无效')
    if (code(bytes, i + 4) === 'AnDs') {
      check(!match, '动画描述符重复')
      const d = readDescriptor(bytes, start)
      check(d.end <= stop, '动画描述符越界')
      match = { d, start, stop }
    }
    i = stop
  }
  check(match, '找不到动画索引')
  return match
}
function mergeAnimation(old, encoded, animation) {
  const { d: a } = section(old),
    { d: b } = section(encoded)
  const entries = new Map()
  for (const [key, rows, keys] of [
    ['FrIn', animation.frames, ['FrID', 'FrDl', 'FrDs', 'FrGA', 'FrGL']],
    ['FSts', animation.animations, ['FsID', 'AFrm', 'FsFr', 'LCnt']],
  ]) {
    const before = descriptorRows(a.at(key)),
      after = descriptorRows(b.at(key))
    check(rows.length === after.length, '动画索引数量不符')
    const items = after.map((item, i) => {
      const row = rows[i],
        prev = before[row._origin]
      if (!prev) return item.raw
      if (!row._edits?.length) return prev.raw
      return descriptorLike(
        prev,
        item,
        keys.filter((k) => row._edits.includes(k)),
      )
    })
    entries.set(key, descriptorList(a.at(key), items))
  }
  if (animation._switch) entries.set('AFSt', b.at('AFSt')?.bytes)
  return animationBody(old, patchDescriptor(a, entries))
}
function animationBody(old, replacement) {
  const { d, start, stop } = section(old)
  // AnDs includes its four-byte alignment in both inner and outer sizes.
  // A two-byte boundary can make Photoshop silently load a single still.
  const raw = replacement ?? old.subarray(start, d.end)
  const tail = old.subarray(d.end, stop)
  const keep = tail.some((v) => v) ? tail : new Uint8Array()
  const body = join([raw, keep, new Uint8Array((4 - ((raw.length + keep.length) % 4)) % 4)])
  const length = view(old).getUint32(8) + body.length - (stop - start)
  return join([
    old.subarray(0, 8),
    be32(length),
    old.subarray(12, start - 4),
    be32(body.length),
    body,
    old.subarray(stop),
  ])
}
function mergeHeader(old, encoded) {
  check(
    old.length >= 28 && view(old).getUint32(4) === 2 && view(old).getUint32(8) >= 16,
    '不支持的动画头信息',
  )
  return join([old.subarray(0, 12), encoded.subarray(12, 24), old.subarray(24)])
}
export function saveFrames(d, bytes, fresh) {
  if (!d.framesChanged) return bytes
  const scan = scanPSD(bytes),
    source = frameResources(bytes, scan)
  const patches = new Map()
  if (!d.original) {
    if (!source.mani) return bytes
    const { id, payload } = source.mani
    const aligned = animationBody(payload)
    if (payload.length === aligned.length) return bytes
    patches.set(id, aligned)
    return replaceResources(bytes, scan, patches)
  }
  const after = frameResources(fresh, scanPSD(fresh))
  for (const k of ['mani', 'mfri']) {
    const prev = source[k],
      next = after[k]
    if (!d.animation) {
      if (prev) patches.set(prev.id, null)
      continue
    }
    check(next, '缺少帧动画资源')
    const data = prev
      ? k === 'mani'
        ? mergeAnimation(prev.payload, next.payload, d.animation)
        : mergeHeader(prev.payload, next.payload)
      : k === 'mani' ? animationBody(next.payload) : next.payload
    patches.set(prev?.id ?? source.allocate(), data)
  }
  return replaceResources(bytes, scan, patches)
}
