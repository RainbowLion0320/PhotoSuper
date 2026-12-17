// The same Photoshop adjustment may have a legacy block, an optional
// descriptor, and extra data after the documented payload. Limit changes
// to the fields whose semantic values were edited.
import info from 'ag-psd/dist/additionalInfo.js'
import { createWriter, writeBytes, getWriterBuffer } from 'ag-psd/dist/psdWriter.js'
import { check } from './surface.js'
import { view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { readDescriptor } from './descriptor-bytes.js'
import { mergeNativeDescriptor } from './style-record.js'
import { mergeCurves, mergeLevels, readCurveRecords, sameBytes } from './curve-record.js'
import { filterXYZ } from './photo-color.js'

export const adjustmentTags = [
  'brit',
  'levl',
  'curv',
  'expA',
  'vibA',
  'hue2',
  'blnc',
  'blwh',
  'phfl',
  'mixr',
  'clrL',
  'nvrt',
  'post',
  'thrs',
  'grdm',
  'selc',
]
const tags = [...adjustmentTags, 'CgEd']
const activeKey = (k) => (k === 'hue ' ? 'hue2' : k)
export function adjustmentOrigin(layer, record, bytes) {
  if (!layer.adjustment || !record) return
  const blocks = record.blocks.filter((t) => tags.includes(activeKey(t.key)))
  const bodies = Object.fromEntries(
    blocks.map((t) => [activeKey(t.key), bytes.subarray(t.data, t.data + t.length)]),
  )
  return {
    initial: layer.adjustment,
    bodies,
    ambiguous:
      blocks.filter((t) => t.key !== 'CgEd').length > 1 || blocks.length !== Object.keys(bodies).length,
  }
}

function update(out, at, prev, next, offset, size) {
  const a = prev.subarray(offset, offset + size),
    b = next.subarray(offset, offset + size)
  if (!sameBytes(a, b)) {
    check(b.length === size && out.length >= at + size, '调整图层缺少对应的原始字段')
    out.set(b, at)
  }
}
function sections(src, prev, next, parts) {
  const out = new Uint8Array(src)
  let i = 0
  for (const size of parts) {
    update(out, i, prev, next, i, size)
    i += size
  }
  return out
}
const shorts = (n) => Array(n).fill(2)
const fixed = {
  brit: [2, 2, 2, 1],
  expA: [2, 4, 4, 4],
  hue2: [2, 1, 1, ...shorts(48)],
  blnc: [...shorts(9), 1],
  post: [2],
  thrs: [2],
  selc: shorts(42),
  mixr: shorts(22),
}
function photo(src, prev, next, adjustment) {
  if (view(src).getUint16(0) === 2) return sections(src, prev, next, [2, 10, 4, 1])
  check(view(src).getUint16(0) === 3 && src.length >= 19, '照片滤镜 XYZ 记录无效')
  const out = new Uint8Array(src)
  if (!sameBytes(prev.subarray(2, 12), next.subarray(2, 12))) {
    const xyz = filterXYZ(adjustment.color)
    for (const [i, v] of xyz.entries()) view(out).setInt32(2 + 4 * i, Math.round(32768 * v))
  }
  update(out, 14, prev, next, 12, 4)
  update(out, 18, prev, next, 16, 1)
  return out
}
function gradientData(src) {
  const v = view(src)
  let p = 4
  const take = (n) => {
    check(p + n <= src.length, '渐变映射记录不完整')
    p += n
    return src.subarray(p - n, p)
  }
  const method = take(src[4] ? 4 : 0)
  const name = take(4 + 2 * v.getUint32(p))
  const list = (size) => {
    const count = v.getUint16(p)
    check(count <= 4096, '渐变映射的色标过多')
    return take(2 + count * size)
  }
  return {
    head: src.subarray(0, 4),
    method,
    name,
    colors: list(20),
    opacity: list(10),
    params: take(38),
    tail: src.subarray(p),
  }
}
// Associate source stops even if a new one was inserted before them. The
// final short in each color row and unused color components are opaque.
function patchStops(source, previous, next, color) {
  if (sameBytes(previous, next)) return source
  check(source.length === previous.length, '原渐变映射的色标数量异常')
  const size = color ? 20 : 10
  const rows = (bytes) =>
    Array.from({ length: view(bytes).getUint16(0) }, (_, i) =>
      bytes.subarray(2 + i * size, 2 + (i + 1) * size),
    )
  const orig = rows(source),
    prev = rows(previous),
    after = rows(next)
  const matched = new Map(),
    used = new Set()
  for (const [left, right] of [
    [0, size],
    [8, color ? 18 : 10],
    [0, 4],
  ]) {
    const key = (r) => String.fromCharCode(...r.subarray(left, right))
    const remaining = new Map()
    for (let i = prev.length - 1; i >= 0; i--) {
      if (used.has(i)) continue
      const name = key(prev[i])
      if (!remaining.has(name)) remaining.set(name, [])
      remaining.get(name).push(i)
    }
    for (const [i, row] of after.entries()) {
      if (matched.has(i)) continue
      const j = remaining.get(key(row))?.pop()
      if (j == null) continue
      matched.set(i, j)
      used.add(j)
    }
  }
  return join([
    next.subarray(0, 2),
    ...after.map((row, i) => {
      const j = matched.get(i) ?? (prev.length === after.length && !used.has(i) ? i : undefined)
      if (j == null) return row
      if (!color) return sections(orig[j], prev[j], row, [4, 4, 2])
      // Replacing the color space requires initializing all its components.
      if (!sameBytes(prev[j].subarray(8, 10), row.subarray(8, 10)))
        return sections(orig[j], prev[j], row, [4, 4, 10, 2])
      return sections(orig[j], prev[j], row, [4, 4, ...shorts(6)])
    }),
  ])
}
function gradientMap(src, prev, next) {
  const a = gradientData(src),
    b = gradientData(prev),
    c = gradientData(next)
  const value = (k) => (sameBytes(b[k], c[k]) ? a[k] : c[k])
  const header = sections(a.head, b.head, c.head, [2, 1, 1])
  const body = join([
    header,
    value('method'),
    value('name'),
    patchStops(a.colors, b.colors, c.colors, true),
    patchStops(a.opacity, b.opacity, c.opacity, false),
    sections(a.params, b.params, c.params, [2, 2, 2, 2, 4, 2, 2, 4, 2, ...shorts(8)]),
  ])
  // Adobe uses a pair of reserved bytes followed by alignment. The PSD
  // writer already rounds grdm up to four bytes. Reusing a padding word
  // on the opposite alignment accumulates two bytes on every edit.
  let tail = a.tail
  if (
    src.length % 4 === 0 &&
    (body.length + tail.length) % 4 === 2 &&
    tail.length >= 4 &&
    tail.at(-1) === 0 &&
    tail.at(-2) === 0
  )
    tail = tail.subarray(0, -2)
  return join([body, tail])
}
function descriptor(src, prev, next, prefix) {
  const a = readDescriptor(src, prefix),
    b = readDescriptor(prev, prefix),
    c = readDescriptor(next, prefix)
  return join([src.subarray(0, prefix), mergeNativeDescriptor(a, b, c), src.subarray(a.end)])
}

function merge(key, src, prev, next, adjustment) {
  if (sameBytes(prev, next)) return src
  switch (key) {
    case 'levl':
      return mergeLevels(src, prev, next)
    case 'curv':
      return mergeCurves(src, prev, next)
    case 'phfl':
      return photo(src, prev, next, adjustment)
    case 'grdm':
      return gradientMap(src, prev, next)
    case 'CgEd':
    case 'blwh':
    case 'vibA':
    case 'clrL':
      return descriptor(src, prev, next, key === 'clrL' ? 2 : 0)
    case 'nvrt':
      return src
    case 'mixr':
      if (src.length < next.length && prev[3] !== next[3]) return next
  }
  return sections(src, prev, next, fixed[key])
}

function encode(write, adjustment) {
  const writer = createWriter()
  write(writer, { adjustment })
  return new Uint8Array(getWriterBuffer(writer))
}
export function adjustmentWriter(callback) {
  const saved = []
  try {
    for (const key of tags) {
      const handler = info.infoHandlersMap[key]
      const { write, has } = handler
      saved.push({ handler, write, has })
      if (key === 'CgEd') {
        // CgEd also holds useLegacy. Retain the descriptor on a switch
        // back to legacy brightness, including any independent flags.
        handler.has = (l) =>
          has(l) || !!(l.adjustment?.type === 'brightness/contrast' && l.adjustmentOrigin?.bodies.CgEd)
      }
      handler.write = (w, l, ...args) => {
        const start = w.offset
        const origin = l.adjustmentOrigin
        if (!origin || !origin.bodies[key]) {
          write(w, l, ...args)
          // ag-psd emits Crv v4 for both point curves and pencil tables.
          // Photoshop requires v3 for the latter.
          if (key === 'curv' && l.adjustment.values) {
            const bytes = new Uint8Array(w.buffer, start, w.offset - start)
            const { extraVersionOffset } = readCurveRecords(bytes)
            if (extraVersionOffset != null) view(bytes).setUint16(extraVersionOffset, 3)
          }
        } else {
          check(!origin.ambiguous, '原调整图层的记录重复，已停止覆盖')
          const prev = encode(write, origin.initial),
            next = encode(write, l.adjustment)
          writeBytes(w, merge(key, origin.bodies[key], prev, next, l.adjustment))
        }
        // Photoshop rejects an otherwise valid 3D LUT if the clrL payload
        // ends on a two-byte boundary. The padding belongs to the block.
        if (key === 'clrL') writeBytes(w, new Uint8Array((4 - ((w.offset - start) % 4)) % 4))
      }
    }
    return callback()
  } finally {
    for (const { handler, write, has } of saved) Object.assign(handler, { write, has })
  }
}
