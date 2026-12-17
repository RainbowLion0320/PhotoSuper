// Version 2.3 Photoshop style libraries, with original style records,
// embedded Patt records and optional preset hierarchy retained separately.
import { createReader } from 'ag-psd/dist/psdReader.js'
import { readVersionAndDescriptor, parseEffects } from 'ag-psd/dist/descriptor.js'
import { withEnums } from './psd-enums.js'
import { check, number } from './surface.js'
import { uniqueId } from './smart.js'
import { be16, be32, unicode, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { descriptorField as field, patchDescriptor, readDescriptor } from './descriptor-bytes.js'
import { readTexture, mergeStyles } from './style-record.js'
import { decodePatternRecord, unframePattern } from './pattern-library.js'
import { documentPatterns, addPatterns } from './pattern-tool.js'
import {
  objectBytes,
  enumField,
  numberField,
  layerBlend,
  writeBlend,
  readBlend,
  applyBlend,
} from './style-blend.js'

export const maxASL = 64 * 1024 * 1024
const modes = { RGB: 'RGBC', CMYK: 'ECMY', Lab: 'LbCl', Grayscale: 'Gryc', Duotone: 'Dtn ' }
const multiple = ['dropShadow', 'innerShadow', 'stroke', 'solidFill', 'gradientOverlay']
const head = join([be16(2), signature('8BSL'), be16(3)])
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
const version = be32(16)
const align = (n) => Math.ceil(n / 4) * 4
const text = (k, t) => field(k, 'TEXT', unicode(t))
const obj = (k, data) => field(k, 'Objc', data)
const recast = (id, d) =>
  objectBytes(
    id,
    d.items.map((v) => v.bytes),
  )
const keys = (e) =>
  [e?.patternOverlay, e?.bevel, ...(e?.stroke || [])].map((v) => v?.pattern?.id).filter(Boolean)

function checkLength(n) {
  check(n <= maxASL, '样式库超出 64 MiB，请拆分后操作')
}
function patternsFrom(bytes) {
  const v = view(bytes),
    rows = []
  let p = 0,
    budget = 96 * 1024 * 1024
  const ids = new Set()
  while (p < bytes.length) {
    check(p + 4 <= bytes.length && rows.length < 4096, '样式库图案表截断或过长')
    const n = v.getUint32(p),
      end = p + 4 + align(n)
    check(n >= 24 && end <= bytes.length, '内嵌图案边界异常')
    const data = bytes.subarray(p, end),
      record = { key: 'Patt', data }
    unframePattern(record)
    const pattern = decodePatternRecord(data, budget)
    check(pattern.id && !ids.has(pattern.id), '图案标识重复或丢失')
    ids.add(pattern.id)
    budget -= pattern.data.length + (pattern.samples?.byteLength || 0)
    rows.push({ pattern, record })
    p = end
  }
  return rows
}
function styleFrom(raw) {
  const b = raw.subarray(4, 4 + view(raw).getUint32(0))
  const idTree = readDescriptor(b)
  const tree = readDescriptor(b, idTree.end)
  const r = createReader(b.buffer, b.byteOffset, b.byteLength)
  r.totalMemoryLimit = 128 * 1024 * 1024
  const name = readVersionAndDescriptor(r, true),
    s = readVersionAndDescriptor(r, true)
  check(r.offset === tree.end && s._classID === 'Styl', '样式结构不匹配')
  const mode = Object.keys(modes).find((m) => 'ClrS.' + modes[m] === s.documentMode?.ClrS) ?? 'RGB'
  const entry = {
    id: name.Idnt || '',
    name: name['Nm  '] || '未命名样式',
    mode,
    depth: s.documentMode?.Dpth ?? 8,
    raw,
  }
  check(
    typeof entry.name === 'string' &&
      entry.name.length <= 4096 &&
      typeof entry.id === 'string' &&
      entry.id.length <= 1024,
    '无效的样式名或标识',
  )
  if (tree.at('Lefx')) {
    const fx = tree.at('Lefx').child
    check(fx && s.Lefx, '缺少样式效果对象')
    const effects = withEnums(() => parseEffects(s.Lefx, r))
    check(
      multiple.every((k) => (effects[k]?.length ?? 0) <= 256),
      '样式包含过多同类效果',
    )
    readTexture(effects, fx)
    entry.effects = effects
    const body = join([be32(0), version, recast('null', fx)])
    entry.origin = {
      body,
      key: multiple.some((k) => effects[k]?.length > 1) ? 'lmfx' : 'lfx2',
      initial: effects,
    }
  }
  entry.blend = readBlend(s.blendOptions, mode)
  return entry
}
export function readASL(bytes) {
  check(
    bytes instanceof Uint8Array && bytes.length >= 16 && same(bytes.subarray(0, 8), head),
    '请使用 Photoshop ASL 2.3 样式库',
  )
  checkLength(bytes.length)
  const v = view(bytes)
  let p = 12 + v.getUint32(8)
  check(p + 4 <= bytes.length, '样式库图案表越界')
  const patterns = patternsFrom(bytes.subarray(12, p))
  const count = v.getUint32(p)
  p += 4
  check(count <= 10000 && count <= Math.floor((bytes.length - p) / 4), '样式数量超出范围')
  const entries = [],
    warnings = []
  for (let i = 0; i < count; i++) {
    check(p + 4 <= bytes.length, '样式长度丢失')
    const len = v.getUint32(p),
      end = p + 4 + align(len)
    check(
      len >= 24 && p + 4 + len <= bytes.length && (end <= bytes.length || i === count - 1),
      '样式记录被截断',
    )
    const raw = bytes.subarray(p, end)
    try {
      entries.push(styleFrom(raw))
    } catch (e) {
      // A newer descriptor may coexist with usable styles. Keep it for
      // round trips, but do not offer it as an editable preset.
      const error = '样式 ' + (i + 1) + ' 无法解析。' + e.message
      warnings.push(error)
      entries.push({ name: '未识别样式 ' + (i + 1), raw, error })
    }
    p = Math.min(end, bytes.length)
  }
  const extra = bytes.subarray(p)
  if (extra.some(Boolean)) warnings.push('原库含附加的分组或扩展数据，整库保存时保留。')
  return { entries, patterns, extra, warnings }
}

function encodeEntry(entry) {
  if (entry.raw && !entry.rename) return entry.raw
  const name = entry.rename || entry.name
  check(
    typeof name === 'string' && name.length > 0 && name.length <= 4096 && !name.includes('\0'),
    '样式名称无效',
  )
  let body
  if (entry.raw) {
    const prior = entry.raw.subarray(4, 4 + view(entry.raw).getUint32(0))
    const id = readDescriptor(prior)
    body = join([patchDescriptor(id, new Map([['Nm  ', text('Nm  ', name)]])), prior.subarray(id.end)])
  } else {
    const mode = modes[entry.mode]
    check(mode, '此颜色模式不支持样式库')
    const doc = objectBytes('documentMode', [
      enumField('ClrS', 'ClrS', mode),
      numberField('Dpth', entry.depth),
    ])
    const props = [obj('documentMode', doc)]
    if (entry.effects) {
      const d = readDescriptor(mergeStyles(entry.effects, entry.origin, true))
      props.push(obj('Lefx', recast('Lefx', d)))
    }
    if (entry.blend) props.push(obj('blendOptions', writeBlend(entry.blend, entry.mode)))
    const id = objectBytes('null', [text('Nm  ', name), text('Idnt', entry.id || uniqueId())])
    body = join([version, id, version, objectBytes('Styl', props)])
  }
  const size = align(body.length)
  return join([be32(size), body, new Uint8Array(size - body.length)])
}
export function writeASL(lib) {
  const { entries, patterns = [], extra = new Uint8Array() } = lib
  check(
    Array.isArray(entries) && entries.length <= 10000 && (entries.length || patterns.length),
    '请选择要保存的样式',
  )
  const rows = patterns.map((p) => p.record.data)
  const n = rows.reduce((n, b) => n + b.length, 0)
  let size = n + 16 + extra.length
  checkLength(size)
  const values = entries.map((e) => {
    const raw = encodeEntry(e)
    size += raw.length
    checkLength(size)
    return raw
  })
  return join([head, be32(n), ...rows, be32(entries.length), ...values, extra])
}
export function subsetStyles(lib, indices) {
  check(Array.isArray(indices) && indices.length > 0, '请先选择样式')
  const entries = indices.map((i) => lib.entries[number(i, 0, lib.entries.length - 1, true)])
  const wanted = new Set(entries.flatMap((e) => keys(e.effects)))
  const unknown = entries.some((e) => e.error)
  return { entries, patterns: lib.patterns.filter((p) => unknown || wanted.has(p.pattern.id)) }
}
export function stylesFromLayers(d, layers, blending = true) {
  const entries = layers.map((l) => ({
    id: uniqueId(),
    name: l.name || '未命名图层',
    layerId: l.id,
    effects: l.effects,
    origin: l.styleOrigin,
    blend: blending ? layerBlend(d, l) : undefined,
    mode: d.mode,
    depth: d.depth,
  }))
  const wanted = new Set(entries.flatMap((e) => keys(e.effects)))
  const patterns = wanted.size ? documentPatterns(d).filter((e) => wanted.has(e.pattern.id)) : []
  check(patterns.length === wanted.size, '样式引用了缺失的图案，无法导出独立预设')
  return { entries, patterns }
}
export function applyPreset(d, o, layers, api) {
  const lib = o.library
  check(Array.isArray(lib?.entries) && lib.entries.length, '请先加载 ASL 样式库')
  const {
    entries: [entry],
    patterns,
  } = subsetStyles(lib, [o.index ?? 0])
  check(!entry.error, entry.error)
  check(o.blending === undefined || typeof o.blending === 'boolean', '混合选项需为开关')
  if (patterns.length) addPatterns(d, patterns)
  for (const id of keys(entry.effects))
    check(
      d.patterns?.some((p) => p.id === id),
      '样式引用了缺失的图案 ' + id,
    )
  for (const l of layers) {
    api.setLayerStyle(l, entry.effects, entry.origin, api.mark)
    if (o.blending !== false) applyBlend(d, l, entry, api)
  }
  return layers[0].id
}
