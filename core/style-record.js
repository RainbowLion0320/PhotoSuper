// Native effects can include inactive Photoshop slots, vendor fields and
// subpixel values that a normalized style does not express. Use two temporary
// encodings to identify only the changed fields in the source descriptor.
import info from 'ag-psd/dist/additionalInfo.js'
import { createWriter, writeBytes, getWriterBuffer } from 'ag-psd/dist/psdWriter.js'
import { serializeEffects, writeVersionAndDescriptor } from 'ag-psd/dist/descriptor.js'
import { writeEffects } from 'ag-psd/dist/effectsHelpers.js'
import { withEnums } from './psd-enums.js'
import { check } from './surface.js'
import { signature, be32, be16, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import {
  readDescriptor,
  patchDescriptor,
  replaceField,
  descriptorField,
  float64,
} from './descriptor-bytes.js'
import { descriptorRows, descriptorList } from './layer-metadata.js'

export const styleTags = ['lfx2', 'lmfx', 'lfxs']
const codes = {
  dropShadow: ['DrSh', 'dropShadowMulti'],
  innerShadow: ['IrSh', 'innerShadowMulti'],
  stroke: ['FrFX', 'frameFXMulti'],
  solidFill: ['SoFi', 'solidFillMulti'],
  gradientOverlay: ['GrFl', 'gradientFillMulti'],
  outerGlow: ['OrGl'],
  innerGlow: ['IrGl'],
  bevel: ['ebbl'],
  satin: ['ChFX'],
  patternOverlay: ['patternFill'],
}
const pct = {
  Opct: 'opacity',
  hglO: 'highlightOpacity',
  sdwO: 'shadowOpacity',
  srgR: 'strength',
  Nose: 'noise',
  Inpr: 'range',
  ShdN: 'jitter',
  'Scl ': 'scale',
}
const items = (v) => (Array.isArray(v) ? v : v ? [v] : [])
const same = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]))
const modern = (body) => readDescriptor(body, 4)
const styleBody = (b, t) => t && b.subarray(t.data, t.end)
const fit = (d) => d.bytes.subarray(d.header, d.end)
const header = (d) => d.bytes.subarray(d.header, d.countPos)
const rawName = (b, offset) => String.fromCharCode(...b.subarray(offset, offset + 4))

// Bevel texture depth and invert are not modeled by ag-psd. Some writers
// include a trailing space on the long ID. Keep that spelling on edits.
export function readTexture(effects, d) {
  const bevel = effects?.bevel,
    info = d.at('ebbl')?.child
  if (!bevel || !info) return
  const depth = info.at('textureDepth') ?? info.at('textureDepth '),
    invert = info.at('InvT')
  if (depth?.type === 'UntF' && rawName(depth.payload, 0) === '#Prc') {
    const n = view(depth.payload).getFloat64(4) / 100
    if (Number.isFinite(n)) bevel.textureDepth = n
  }
  if (invert?.type === 'bool') bevel.textureInvert = !!invert.payload[0]
}
function writeTexture(bytes, bevel) {
  if (bevel?.textureDepth == null && bevel?.textureInvert == null) return bytes
  const d = readDescriptor(bytes),
    field = d.at('ebbl')
  const changes = new Map()
  if (bevel.textureDepth != null)
    changes.set(
      'textureDepth',
      descriptorField('textureDepth', 'UntF', join([signature('#Prc'), float64(bevel.textureDepth * 100)])),
    )
  if (bevel.textureInvert != null)
    changes.set('InvT', descriptorField('InvT', 'bool', Uint8Array.of(+bevel.textureInvert)))
  return patchDescriptor(d, new Map([['ebbl', replaceField(field, patchDescriptor(field.child, changes))]]))
}
export function styleOrigin(layer, record, bytes) {
  if (!layer.effects || !record) return
  const blocks = record.blocks.filter((t) => styleTags.includes(t.key))
  const old = record.blocks.filter((t) => t.key === 'lrFX')
  const body = styleBody(bytes, blocks[0])
  const legacy = styleBody(bytes, old[0])
  const legacyBevel = !body && old.length === 1 && layer.effects.bevel
  if (legacyBevel && legacyBevel.size?.value > 0) {
    // lrFX stores absolute depth, whereas the live style uses a
    // dimensionless ratio. Emboss splits its width across the edge.
    legacyBevel.strength /= legacyBevel.size.value
    if (splitBevel(legacyBevel)) legacyBevel.size.value *= 2
  }
  if (body && (layer.effects.bevel?.useTexture || layer.effects.bevel?.pattern)) {
    try {
      readTexture(layer.effects, modern(body))
    } catch {
      // Preserve opaque styles. A later request to edit one must parse
      // the original successfully before mergeStyles can write any bytes.
    }
  }
  return {
    initial: layer.effects,
    key: blocks[0]?.key,
    body,
    legacy,
    opacityTies: blocks.length === 1 && old.length === 1 ? opacityTies(layer.effects, legacy) : undefined,
    ambiguous: blocks.length > 1 || old.length > 1,
  }
}
export function encodedStyles(effects, multi = true) {
  const writer = createWriter()
  const fields = withEnums(() => serializeEffects(effects, writer, multi))
  for (const [kind, [key, list]] of Object.entries(codes)) {
    const src = items(effects[kind]),
      dest = items(fields[list] || fields[key])
    for (const [i, out] of dest.entries()) {
      const e = src[i]
      for (const [k, prop] of Object.entries(pct)) {
        const value = e[prop]
        if (out[k]?.units === 'Percent' && Number.isFinite(value)) out[k].value = value * 100
      }
    }
  }
  writeVersionAndDescriptor(writer, '', 'null', fields)
  return writeTexture(new Uint8Array(getWriterBuffer(writer)), effects.bevel)
}

// Merge nested colors, gradient stops, contours and unit values. Preserve the
// class name and aliases of the actual Photoshop file when the type survives.
export { merge as mergeNativeDescriptor }
function merge(old, before, after) {
  if (same(fit(before), fit(after))) return fit(old)
  if (!same(header(before), header(after))) return fit(after)
  const changes = new Map()
  for (const key of new Set([...before.items, ...after.items].map((v) => v.key))) {
    const a = before.at(key),
      b = after.at(key),
      prior = old.at(key)
    if (same(a?.bytes, b?.bytes)) continue
    let raw = b?.bytes
    if (a?.child && b?.child && prior?.child && a.type === b.type && prior.type === b.type) {
      raw = replaceField(prior, merge(prior.child, a.child, b.child))
    } else if (
      a?.type === 'VlLs' &&
      b?.type === 'VlLs' &&
      prior?.type === 'VlLs' &&
      ['Clrs', 'Trns', 'Crv '].includes(key)
    ) {
      const x = descriptorRows(a),
        y = descriptorRows(b),
        z = descriptorRows(prior)
      if (x.length === y.length && z.length === x.length)
        raw = descriptorList(
          prior,
          y.map((row, i) => join([signature('Objc'), merge(z[i].d, x[i].d, row.d)])),
        )
    }
    if (key === 'textureDepth' && !prior && old.at('textureDepth ')) {
      changes.set('textureDepth ', b ? replaceField(old.at('textureDepth '), b.payload) : null)
    } else changes.set(key, raw)
  }
  return patchDescriptor(old, changes)
}
function readFamily(d, keys) {
  const entries = d.items.filter((row) => keys.includes(row.key))
  check(entries.length < 2, '图层样式存在重复的单项或列表')
  const field = entries[0]
  if (!field) return { rows: [] }
  if (field.type === 'VlLs') return { field, rows: descriptorRows(field).map((r) => r.d) }
  check(field.child, '样式不是描述符对象')
  return { field, rows: [field.child] }
}
function familyChanges(old, before, after, kind, order, edits) {
  const keys = codes[kind]
  const a = readFamily(before, keys),
    b = readFamily(after, keys)
  const unchanged = !order || order.every((n, i) => n === i)
  if (unchanged && same(a.field?.bytes, b.field?.bytes)) return
  const original = readFamily(old, keys)
  const field = original.field
  if (!b.field) {
    if (field) edits.set(field.key, null)
    return
  }
  if (!a.field || !field) {
    if (field && field.key !== b.field.key) edits.set(field.key, null)
    edits.set(b.field.key, b.field.bytes)
    return
  }
  check(a.rows.length === original.rows.length, '样式列表无法与原稿对应')
  const rows = b.rows.map((d, i) => {
    const from = order ? order[i] : i
    if (from == null || !a.rows[from]) return fit(d)
    return merge(original.rows[from], a.rows[from], d)
  })
  const list = rows.length > 1 || field.type === 'VlLs'
  const use = list ? (field.type === 'VlLs' ? field : b.field) : field
  check(!list || use.type === 'VlLs', '未找到多个图层样式的描述符')
  if (field.key !== use.key) edits.set(field.key, null)
  const result = list
    ? descriptorList(
        use,
        rows.map((v) => join([signature('Objc'), v])),
      )
    : replaceField(use, rows[0])
  edits.set(use.key, result)
}

export function mergeStyles(effects, source, multi = true) {
  check(!source?.ambiguous, '存在多份样式记录，不能安全更新')
  if (!source?.body) return encodedStyles(effects, multi)
  const before = readDescriptor(encodedStyles(source.initial)),
    after = readDescriptor(encodedStyles(effects))
  const old = modern(source.body)
  const edits = new Map()
  for (const key of ['Scl ', 'masterFXSwitch', 'numModifyingFX']) {
    if (key === 'numModifyingFX' && !old.at(key) && !multi) continue
    if (
      !same(before.at(key)?.bytes, after.at(key)?.bytes) ||
      (multi && key === 'numModifyingFX' && !old.at(key) && source.key === 'lfx2')
    )
      edits.set(key, after.at(key)?.bytes)
  }
  for (const kind of Object.keys(codes)) familyChanges(old, before, after, kind, source.order?.[kind], edits)
  if (!edits.size) return fit(old)
  const result = patchDescriptor(old, edits)
  // Ignore alignment padding only. Non-zero extensions are part of the record.
  const tail = source.body.subarray(old.end)
  return tail.some(Boolean) ? join([result, tail]) : result
}

// Old clients consult a second, fixed-layout lrFX block. Patch complete
// fields rather than byte differences, retaining reserved bits and colors.
const widths = {
  dsdw: [4, 4, 4, 4, 10, 8, 1, 1, 1, 10],
  isdw: [4, 4, 4, 4, 10, 8, 1, 1, 1, 10],
  oglw: [4, 4, 10, 8, 1, 1, 10],
  iglw: [4, 4, 10, 8, 1, 1, 1, 10],
  bevl: [4, 4, 4, 8, 8, 10, 10, 1, 1, 1, 1, 1, 1, 10, 10],
  sofi: [8, 10, 1, 1, 10],
}
const splitBevel = (e) => e.style === 'emboss' || e.style === 'pillow emboss'
function legacyStyle(effects) {
  const b = effects.bevel
  if (!b) return effects
  // A Photoshop 5-compatible bevl needs depth in pixels (16.16 fixed
  // point). Writing the modern srgR ratio here makes Photoshop reject
  // the entire layer below 100%, even when lfx2 is present and valid.
  const radius = (b.size?.value ?? 0) / (splitBevel(b) ? 2 : 1)
  const depth = Math.max(1, Math.min(20, radius * (b.strength ?? 1)))
  return { ...effects, bevel: { ...b, size: { ...b.size, value: radius }, strength: depth } }
}
const legacyBytes = (effects) => {
  const writer = createWriter()
  writeEffects(writer, legacyStyle(effects))
  return new Uint8Array(getWriterBuffer(writer))
}
export function legacyEntries(bytes) {
  const v = view(bytes)
  check(v.byteLength >= 4 && v.getUint16(0) === 0, '旧版图层样式头无效')
  const count = v.getUint16(2),
    rows = new Map()
  let p = 4
  for (let i = 0; i < count; i++) {
    check(p + 12 <= bytes.length && rawName(bytes, p) === '8BIM', '旧版图层样式边界异常')
    const key = rawName(bytes, p + 4),
      end = p + 12 + v.getUint32(p + 8)
    check(end <= bytes.length && !rows.has(key), '旧版图层样式重复或被截断')
    rows.set(key, bytes.subarray(p, end))
    p = end
  }
  return { rows, tail: bytes.subarray(p) }
}

// Two Photoshop encoders can write the same 50% in lfx2 but 127 or 128
// in lrFX. Only the exact half-step is ambiguous. Never let a stale
// legacy style override the descriptor or pick a slot in a multi-effect.
// Offsets include the 12-byte block header and 4-byte version.
const opacityFields = [
  ['bevel', 'bevl', 67, 65, 'highlightOpacity'],
  ['bevel', 'bevl', 67, 66, 'shadowOpacity'],
  ['dropShadow', 'dsdw', 50, 52, 'opacity'],
  ['innerShadow', 'isdw', 50, 52, 'opacity'],
  ['outerGlow', 'oglw', 42, 43, 'opacity'],
  ['innerGlow', 'iglw', 42, 43, 'opacity'],
  ['solidFill', 'sofi', 35, 34, 'opacity'],
]
function opacityTies(effects, legacy) {
  let rows, result
  try {
    rows = legacyEntries(legacy).rows
  } catch {
    return // Leave a malformed optional block opaque.
  }
  for (const [kind, key, enabled, at, field] of opacityFields) {
    const row = rows.get(key)
    const entries = items(effects[kind])
    if (!row?.[enabled] || entries.length !== 1 || entries[0]?.enabled === false) continue
    if (entries[0]?.[field] * 255 !== row[at] + 0.5) continue
    result ??= {}
    result[kind] ??= {}
    result[kind][field] = row[at]
  }
  return result
}
function mergeLegacy(effects, source) {
  const after = legacyBytes(effects)
  if (!source?.legacy) return after
  const orig = legacyEntries(source.legacy)
  const out = new Map(orig.rows)
  const a = legacyEntries(legacyBytes(source.initial)).rows,
    b = legacyEntries(after).rows
  // A changed percentage can round to the same modern byte as before.
  // Still replace the legacy byte when the original rounded down.
  if (source.opacityTies)
    for (const [kind, key, , at, field] of opacityFields) {
      const byte = source.opacityTies[kind]?.[field]
      if (byte != null && a.has(key)) {
        a.get(key)[at] = byte
        if (b.has(key) && items(effects[kind])[0]?.[field] * 255 === byte + 0.5)
          b.get(key)[at] = byte
      }
    }
  for (const [key, fields] of Object.entries(widths)) {
    const before = a.get(key),
      fresh = b.get(key),
      old = orig.rows.get(key)
    // Older PhotoSuper files may still have the ratio written as a
    // subpixel depth. Repair it when a style is actually being saved.
    const fixDepth =
      key === 'bevl' && source.body && fresh && old?.length >= 24 && view(old).getInt32(20) < 65536
    if (same(before, fresh) && !fixDepth) continue
    if (!fresh) {
      out.delete(key)
      continue
    }
    if (!old || !before || old.length < 16) {
      out.set(key, fresh)
      continue
    }
    const patched = new Uint8Array(old)
    if (fixDepth) patched.set(fresh.subarray(20, 24), 20)
    let at = 16
    for (const width of fields) {
      const end = at + width
      if (end <= old.length && !same(before.subarray(at, end), fresh.subarray(at, end)))
        patched.set(fresh.subarray(at, end), at)
      at = end
    }
    out.set(key, patched)
  }
  return join([
    be16(0),
    be16(out.size),
    ...out.values(),
    orig.tail.some(Boolean) ? orig.tail : new Uint8Array(),
  ])
}

// Match the normal writer's tag selection. Scope all overrides to one
// synchronous serialization so unrelated callers keep the original codec.
export function styleWriter(callback) {
  const saved = []
  try {
    for (const key of [...styleTags, 'lrFX']) {
      const handler = info.infoHandlersMap[key]
      saved.push([handler, handler.write, handler.has])
      if (key === 'lfx2' || key === 'lmfx') {
        const has = handler.has
        handler.has = (l) => {
          if (l.styleOrigin?.key === 'lmfx' && l.effects && !info.infoHandlersMap.lfxs.has(l))
            return key === 'lmfx'
          return has(l)
        }
      }
      handler.write = (w, l) => {
        const src = l.styleOrigin
        if (key === 'lrFX') writeBytes(w, mergeLegacy(l.effects, src))
        else {
          writeBytes(w, be32(0))
          writeBytes(w, mergeStyles(l.effects, src, key !== 'lfx2'))
        }
      }
    }
    return callback()
  } finally {
    for (const [handler, write, has] of saved) Object.assign(handler, { write, has })
  }
}
