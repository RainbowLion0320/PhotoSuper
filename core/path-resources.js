import { check, number } from './surface.js'
import { makeGeometry, validatePaths } from './paths.js'
import { signature, be16, be32, resources } from './resources.js'
import { tagData } from './descriptor-bytes.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { concatBytes } from './channel-bytes.js'

// Keep the old Pascal-byte fallback for unmodified paths. Unicode names
// are authoritative in the pths document tag, including in PSB files.
// The local Photoshop Windows client writes Pascal paths in code page
// 936. The same bytes must be repeated in the clipping-path resource.
// Build the inverse lazily from the platform codec, without network fonts
// or a bundled 24k-character table. The pths tag still holds Unicode.
let gbk
function legacyName(text) {
  if (!gbk) {
    const map = new Map()
    try {
      const codec = new TextDecoder('gbk')
      const row = new Uint8Array(190 * 2)
      for (let lead = 0x81; lead <= 0xfe; lead++) {
        for (let k = 0; k < 190; k++) {
          row[2 * k] = lead
          row[2 * k + 1] = k < 63 ? k + 0x40 : k + 0x41
        }
        const chars = Array.from(codec.decode(row))
        if (chars.length !== 190) continue
        for (let j = 0; j < chars.length; j++)
          if (chars[j] !== '\ufffd' && !map.has(chars[j])) map.set(chars[j], lead * 256 + row[2 * j + 1])
      }
    } catch {
      // Some small-ICU hosts have only UTF-8.
    }
    gbk = map
  }
  const codes = []
  for (const c of text) {
    if (c.codePointAt(0) < 128) codes.push(c.charCodeAt(0))
    else {
      const pair = gbk.get(c)
      if (!pair) return null
      codes.push(pair >> 8, pair & 255)
    }
  }
  if (codes.length <= 255) return Uint8Array.from(codes)
}
function encodedName(s, strict = false) {
  check(typeof s === 'string' && s.trim() && s.length <= 255 && !s.includes('\0'), '请输入有效的路径名称')
  if (/[^\x00-\x7f]/.test(s)) {
    const short = legacyName(s)
    if (short) return short
    check(!strict, 'JPEG 旧版路径名不能无损表示这些字符，请修改名称或保留 PSD · ' + s)
  }
  const utf8 = new TextEncoder().encode(s)
  if (utf8.length <= 255) return utf8
  return signature(
    Array.from(s, (v) => (v.charCodeAt(0) < 128 ? v : '?'))
      .join('')
      .slice(0, 255),
  )
}
function namedPath(path, name) {
  encodedName(name)
  return { ...path, name }
}
export function loadPaths(d, resources) {
  d.workPath = resources?.workPath
  d.savedPaths = (resources?.savedPaths || []).map((p, i) => ({
    ...p,
    sourcePathIndex: i,
    originalName: p.name,
  }))
  d.clippingPath = resources?.clippingPath
}
export function pathChange(d, o, l) {
  const list = (d.savedPaths || []).slice()
  const work = d.workPath
  const at = () => list[number(o.index, 0, list.length - 1, true)]
  function source() {
    let v
    if (l) {
      check(l.vectorMask, '所选图层没有矢量路径')
      v = { ...l.vectorMask, vectorOrigination: l.vectorOrigination }
    } else if (o.paths || o.kind) {
      const shape = makeGeometry(d, o)
      v = { ...shape.vectorMask, vectorOrigination: shape.vectorOrigination }
    } else if (o.sourcePath != null && o.sourcePath !== -1)
      v = list[number(o.sourcePath, 0, list.length - 1, true)]
    else v = work
    check(v?.paths?.length, '没有可用的工作路径')
    return {
      paths: validatePaths(d, v.paths),
      clipboard: v.clipboard,
      fillStartsWithAllPixels: v.fillStartsWithAllPixels,
      vectorOrigination: v.vectorOrigination,
    }
  }
  let changeOrigin = false
  switch (o.action) {
    case 'work': {
      const next = source()
      if (o.append && work?.paths?.length) next.paths = validatePaths(d, [...work.paths, ...next.paths])
      delete next.vectorOrigination
      d.workPath = next
      d.workPathChanged = true
      break
    }
    case 'clear':
      check(work, '没有工作路径')
      d.workPath = undefined
      d.workPathChanged = true
      break
    case 'save': {
      check(list.length < 999, '已达到 PSD 已存路径数量上限')
      let n = list.length + 1
      while (list.some((v) => v.name === '路径 ' + n)) n++
      const item = namedPath(source(), o.name ?? '路径 ' + n)
      check(!list.some((p) => p.name === item.name), '已存在同名路径')
      list.push(item)
      changeOrigin = true
      break
    }
    case 'update': {
      const prev = at()
      list[o.index] = namedPath(source(), prev.name)
      changeOrigin = true
      break
    }
    case 'rename': {
      const prev = at()
      const item = namedPath(prev, o.name)
      check(!list.some((p) => p !== prev && p.name === item.name), '已存在同名路径')
      list[o.index] = item
      if (d.clippingPath?.name === prev.name) {
        d.clippingPath = { ...d.clippingPath, name: item.name }
        d.clipChanged = true
      }
      break
    }
    case 'remove': {
      const prev = at()
      if (d.clippingPath?.name === prev.name) {
        d.clippingPath = undefined
        d.clipChanged = true
      }
      list.splice(o.index, 1)
      changeOrigin = true
      break
    }
    case 'clip': {
      const prev = at()
      d.clippingPath = { name: prev.name, flatness: number(o.flatness ?? 0, 0, 100) }
      d.clipChanged = true
      break
    }
    case 'unclip':
      d.clippingPath = undefined
      d.clipChanged = true
      break
    default:
      throw Error('未知路径操作')
  }
  if (changeOrigin) d.pathOriginsChanged = true
  if (changeOrigin || o.action === 'rename') d.savedPathsChanged = true
  d.savedPaths = list
  d.pathsChanged = true
}
const pathsOnly = (r) => r.standard && r.id >= 2000 && r.id <= 2998
const nameBytes = (bytes, r) => bytes.subarray(r.start + 7, r.start + 7 + bytes[r.start + 6])
function record(id, data, name = new Uint8Array()) {
  const parts = [signature('8BIM'), be16(id), Uint8Array.of(name.length), name]
  if (!(name.length % 2)) parts.push(Uint8Array.of(0))
  parts.push(be32(data.length), data)
  if (data.length % 2) parts.push(Uint8Array.of(0))
  return concatBytes(parts)
}
export function savePathResources(d, base, fresh) {
  if (!d.pathsChanged) return base
  const built = scanPSD(fresh)
  if (d.savedPathsChanged) {
    const idx = built.globalKeys.indexOf('pths')
    check(idx >= 0 || !d.savedPaths.length, '缺少路径 Unicode 名称')
    const block = built.globalBlocks[idx]
    const tag =
      idx < 0 || !d.savedPaths.length
        ? null
        : tagData('pths', fresh.subarray(block.data, block.end), { global: true, large: built.psb })
    base = replaceGlobalBlocks(base, new Map([['pths', tag]]))
  }
  const scan = scanPSD(base),
    old = resources(base, scan)
  const originals = old.filter(pathsOnly)
  const current = resources(fresh, built)
  const generated = new Map(current.filter((r) => r.standard).map((r) => [r.id, r]))
  const edits = new Map()
  if (d.workPathChanged) {
    const work = generated.get(1025)
    check(!d.workPath || work, '工作路径编码失败')
    edits.set(1025, work && record(1025, work.payload))
  }
  if (d.pathOriginsChanged) {
    const origins = generated.get(3000)
    edits.set(3000, origins && record(3000, origins.payload, nameBytes(fresh, origins)))
  }
  if (d.savedPathsChanged) {
    for (const r of originals) edits.set(r.id, null)
    for (const [i, path] of d.savedPaths.entries()) {
      const prev = originals[path.sourcePathIndex]
      const name = prev && path.originalName === path.name ? nameBytes(base, prev) : encodedName(path.name)
      const id = 2000 + i,
        src = path.geometryChanged ? generated.get(id) : prev || generated.get(id)
      check(src, '已存路径编码失败')
      edits.set(id, record(id, src.payload, name))
    }
  }
  if (d.clipChanged) {
    let block
    if (d.clippingPath) {
      const target = d.savedPaths.find((p) => p.name === d.clippingPath.name)
      const prior = originals[target?.sourcePathIndex]
      const text =
        prior && target.originalName === target.name
          ? nameBytes(base, prior)
          : encodedName(d.clippingPath.name)
      const flatness = Math.round(d.clippingPath.flatness * 65536)
      block = record(2999, concatBytes([Uint8Array.of(text.length), text, be32(flatness), be16(1)]))
    }
    edits.set(2999, block)
  }
  const parts = [],
    seen = new Set()
  for (const r of old) {
    if (r.standard && edits.has(r.id)) {
      check(!seen.has(r.id), '路径资源重复，不能安全更新')
      seen.add(r.id)
      if (edits.get(r.id)) parts.push(edits.get(r.id))
    } else parts.push(base.subarray(r.start, r.end))
  }
  for (const [id, bytes] of edits) if (!seen.has(id) && bytes) parts.push(bytes)
  const size = parts.reduce((n, p) => n + p.length, 0)
  return concatBytes([base.subarray(0, scan.resources), be32(size), ...parts, base.subarray(scan.layerMask)])
}

export { record as imageResource, encodedName as pathName }
