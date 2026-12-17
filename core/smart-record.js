// Keep action descriptors, custom meshes and filter parameters outside the
// edited fields in their original binary representation.
import { filterValues } from './filter-catalog.js'
import { patchFilters } from './filter-record.js'
import { recordStack } from './stack-native.js'
import { check } from './surface.js'
import { be32, signature, unicode, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import {
  replaceField,
  descriptorField,
  float64,
  patchDescriptor,
  readDescriptor,
  tagData,
} from './descriptor-bytes.js'

const legacy = ['PlLd', 'plLd']
const modern = ['SoLd', 'SoLE']
const body = (bytes, b) => bytes.subarray(b.data, b.end)
const raw = (bytes, b) => bytes.subarray(b.start, b.end)
const sameCoord = (a, b) => a?.length === b?.length && a?.every((x, i) => Math.abs(x - b[i]) < 0.0000001)
function quad(values) {
  check(values?.length === 8 && values.every(Number.isFinite), '缺少智能对象变换参数')
  return join([be32(8), ...values.flatMap((v) => [signature('doub'), float64(v)])])
}
function legacyPlacement(old, p, flags, fresh) {
  const v = view(old)
  check(v.getUint32(0) === 0x706c634c && v.getUint32(4) === 3, '无法更新旧版置入记录')
  const start = 9 + old[8],
    t = start + 16
  check(t + 68 <= old.length, '旧版置入记录缺少变换矩阵')
  const id = flags.has('smartId')
    ? join([Uint8Array.of(p.id.length), signature(p.id)])
    : old.subarray(8, start)
  const coords = flags.has('smartTransform') ? join(p.transform.map(float64)) : old.subarray(t, t + 64)
  let other =
    flags.has('smartSize') && fresh ? fresh.subarray(9 + fresh[8], 25 + fresh[8]) : old.subarray(start, t)
  if (flags.has('smartStack')) {
    other = Uint8Array.from(other)
    view(other).setUint32(12, p.stackMode ? 3 : 2)
  }
  const warp = flags.has('smartWarp') && fresh ? fresh.subarray(89 + fresh[8]) : old.subarray(t + 64)
  return join([old.subarray(0, 8), id, other, coords, warp])
}
function modernPlacement(old, p, flags, fresh) {
  const v = view(old)
  check(v.getUint32(0) === 0x736f4c44 && [4, 5].includes(v.getUint32(4)), '无法更新智能对象描述符')
  const source = readDescriptor(old, 8),
    next = fresh && readDescriptor(fresh, 8)
  const fields = new Map()
  const take = (k) => {
    check(next, '缺少智能对象写入数据')
    fields.set(k, next.at(k)?.bytes)
  }
  if (flags.has('smartId')) {
    for (const [k, s] of [
      ['Idnt', p.id],
      ['placed', p.placed],
    ])
      if (s) fields.set(k, descriptorField(k, 'TEXT', unicode(s)))
  }
  if (flags.has('smartTransform')) {
    fields.set('Trnf', descriptorField('Trnf', 'VlLs', quad(p.transform)))
    if (source.at('nonAffineTransform') || p.nonAffineTransform)
      fields.set(
        'nonAffineTransform',
        descriptorField('nonAffineTransform', 'VlLs', quad(p.nonAffineTransform ?? p.transform)),
      )
  }
  if (flags.has('smartSize')) for (const k of ['Sz  ', 'Rslt', 'Type', 'PgNm', 'totalPages', 'Crop']) take(k)
  if (flags.has('smartStack')) recordStack(fields, p)
  if (flags.has('smartComp')) {
    take('comp')
    const prior = source.at('compInfo'),
      updated = next.at('compInfo')
    if (prior?.child && updated?.child)
      fields.set(
        'compInfo',
        replaceField(
          prior,
          patchDescriptor(prior.child, new Map(updated.child.items.map((i) => [i.key, i.bytes]))),
        ),
      )
    else take('compInfo')
  }
  if (flags.has('smartWarp')) for (const k of ['warp', 'quiltWarp']) take(k)
  if (flags.has('smartFilter')) {
    const current = source.at('filterFX'),
      updated = next?.at('filterFX')
    if (current && updated && p.filter?.sourceCount != null)
      fields.set('filterFX', patchFilters(current, updated, p.filter))
    else take('filterFX')
  }
  const tail = old.subarray(source.end)
  const extra = tail.some((v) => v !== 0) ? tail : new Uint8Array()
  return join([old.subarray(0, 8), patchDescriptor(source, fields), extra])
}
export function patchSmartTags(original, old, fresh, next, changes, placed, map) {
  const get = (r, keys) => {
    const found = r.blocks.filter((b) => keys.includes(b.key))
    check(found.length <= 1, '智能对象的置入记录重复')
    return found[0]
  }
  const before = get(old, modern),
    after = get(next, modern)
  const a = get(old, legacy),
    b = get(next, legacy)
  if (!placed) {
    for (const block of [before, a, ...old.blocks.filter((b) => ['FEid', 'FXid', 'FELS'].includes(b.key))])
      if (block) map.set(block.key, new Uint8Array())
    return
  }
  if (before) {
    const key = placed.external ? 'SoLE' : 'SoLd'
    const bytes = modernPlacement(body(original, before), placed, changes, after && body(fresh, after))
    map.set(before.key, tagData(key, bytes))
  } else if (after) map.set(after.key, raw(fresh, after))
  else check(a, '缺少智能对象记录')
  if (a) {
    const bytes = placed.external
      ? null
      : legacyPlacement(body(original, a), placed, changes, b && body(fresh, b))
    map.set(a.key, bytes ? tagData(a.key, bytes) : new Uint8Array())
  } else if (b && (!before || before.key === 'SoLE')) map.set(b.key, raw(fresh, b))
}
export function smartDifference(a, b) {
  if (!a || !b) return a === b ? null : 'presence'
  if (a.id !== b.id || a.placed !== b.placed) return 'id'
  if (
    (a.comp ?? -1) !== (b.comp ?? -1) ||
    a.compInfo?.compID !== b.compInfo?.compID ||
    a.compInfo?.originalCompID !== b.compInfo?.originalCompID
  )
    return 'comp'
  if (
    (a.pageNumber || 1) !== (b.pageNumber || 1) ||
    (a.totalPages || 1) !== (b.totalPages || 1) ||
    (a.crop || 0) !== (b.crop || 0)
  )
    return 'page'
  if (!!a.external !== !!b.external) return 'external'
  if (a.type !== b.type || a.width !== b.width || a.height !== b.height) return 'dimensions'
  if (a.stackMode !== b.stackMode) return 'stack renderer'
  if (
    !sameCoord(a.transform, b.transform) ||
    !sameCoord(a.nonAffineTransform || a.transform, b.nonAffineTransform || b.transform)
  )
    return 'transform'
  if (a.warp && a.warp.style !== b.warp?.style) return 'warp'
  if (
    !!a.filter !== !!b.filter ||
    a.filter?.enabled !== b.filter?.enabled ||
    a.filter?.list.length !== b.filter?.list.length
  )
    return 'filter'
  if (a.filter)
    for (const k of ['maskLinked', 'maskEnabled', 'maskExtendWithWhite'])
      if (a.filter[k] !== b.filter[k]) return 'filter.' + k
  if (a.filter)
    for (const [i, f] of a.filter.list.entries()) {
      const g = b.filter.list[i]
      if (
        f.type !== g.type ||
        f.enabled !== g.enabled ||
        f.blendMode !== g.blendMode ||
        Math.abs(f.opacity - g.opacity) > 0.00501
      )
        return 'filter.' + i
      if (f.type === 'liquify') {
        const a = f.filter?.liquifyMesh,
          b = g.filter?.liquifyMesh
        if (a?.length !== b?.length || !a?.every((x, j) => x === b[j])) return 'filter.' + i + '.liquifyMesh'
      }
      if (f.type === 'displace') {
        const a = f.filter?.displacementFile,
          b = g.filter?.displacementFile
        if (a?.signature !== b?.signature || a?.path !== b?.path) return 'filter.' + i + '.displacementFile'
      }
      const old = filterValues(f),
        fresh = filterValues(g)
      for (const [k, value] of Object.entries(old)) {
        const v = fresh[k]
        if (
          typeof v === 'number' ? Math.abs(value - v) > 0.0001 : JSON.stringify(v) !== JSON.stringify(value)
        )
          return 'filter.' + i + '.' + k
      }
    }
  return null
}
