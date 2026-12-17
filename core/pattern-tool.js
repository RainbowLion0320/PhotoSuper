import { check, number } from './surface.js'
import { patternLinked } from './pattern-origin.js'
import { makePattern, readPAT, patternSummary, unframePattern, patternInfo } from './pattern-library.js'
import { packedSelection, selectionWeight } from './selection-mask.js'
import { sampleSource } from './selection-color.js'
import { patternSources, patternTable } from './transfer.js'
import { patternSampleBudget, patternMax } from './pattern-native.js'
import { straightData, encodeLinear, decodeLinear } from './precision.js'
import { eachComponentTile } from './compositor.js'

// A preset taken from a high depth layer must bypass the premultiplied
// 8-bit display canvas. Capture only the requested region. The PAT channel
// representation is a 15+1 bit word or a linear float, including highlights.
function defineNative(doc, layer, s, name) {
  if (layer)
    check(layer.canvas || layer.vectorMask || layer.children || layer.vectorFill, '该图层没有可采样的像素')
  const float = doc.depth === 32
  const { x, y, width, height } = s
  check(width * height * 4 * (float ? 4 : 2) <= patternSampleBudget, '高精度图案过大，请缩小选区')
  const samples = float ? new Float32Array(width * height * 4) : new Uint16Array(width * height * 4)
  let visible = false
  function collect(a, left, top, w, h, divisor, linear) {
    const right = Math.min(left + w, x + width),
      bottom = Math.min(top + h, y + height)
    for (let Y = Math.max(y, top); Y < bottom; Y++)
      for (let X = Math.max(x, left); X < right; X++) {
        const pos = 4 * ((Y - top) * w + X - left)
        const i = 4 * ((Y - y) * width + X - x)
        const alpha = Math.min(1, Math.max(0, ((a[pos + 3] / divisor) * selectionWeight(s, X, Y)) / 255))
        samples[i + 3] = float ? alpha : Math.round(alpha * 32768)
        if (!samples[i + 3]) continue
        for (let k = 0; k < 3; k++) {
          const value = a[pos + k] / divisor
          samples[i + k] = float
            ? linear
              ? value
              : decodeLinear(value)
            : Math.round(Math.max(0, Math.min(1, linear ? encodeLinear(value) : value)) * 32768)
        }
        visible = true
      }
  }
  if (layer?.canvas) {
    const left = layer.left || 0,
      top = layer.top || 0
    const raw = straightData(layer.canvas)
    const image = raw || layer.canvas.getContext('2d').getImageData(x - left, y - top, width, height)
    const a = image.data
    const linear = a instanceof Float32Array
    collect(
      a,
      raw ? left : x,
      raw ? top : y,
      image.width,
      image.height,
      linear ? 1 : a instanceof Uint16Array ? 65535 : 255,
      linear,
    )
  } else {
    // Merged capture must not call the display renderer. Read only the
    // selected tiles, with native linear samples before exposure mapping.
    const source = layer ? { ...doc, layers: [{ ...layer, hidden: false }], recompose: true } : doc
    eachComponentTile(source, (a, b) => collect(a, b.x, b.y, b.w, b.h, 1, float), false, s)
  }
  check(visible, '图案范围内没有可见像素')
  return makePattern(width, height, samples, name ?? '自定图案')
}

export function definePattern(doc, o, layer) {
  const s = packedSelection(doc, o.selection || { x: 0, y: 0, width: doc.width, height: doc.height })
  check(s, '选区没有可取样的像素')
  const { x, y, width, height } = s
  check(width * height <= 24 * 1024 * 1024, '请先选择较小的区域定义图案')
  if (doc.depth === 16 || doc.depth === 32) return defineNative(doc, layer, s, o.name)
  const source = sampleSource(doc, layer, !layer)
  const out = new Uint8Array(width * height * 4)
  let visible = false
  for (let j = y, i = 0; j < y + height; j++)
    for (let u = x; u < x + width; u++, i += 4) {
      const pos = 4 * (j * doc.width + u)
      const a = Math.round((source.data[pos + 3] * selectionWeight(s, u, j)) / 255)
      if (!a) continue
      out[i] = source.data[pos]
      out[i + 1] = source.data[pos + 1]
      out[i + 2] = source.data[pos + 2]
      out[i + 3] = a
      visible = true
    }
  check(visible, '图案范围内没有可见像素')
  return makePattern(width, height, out, o.name ?? '自定图案')
}
export function documentPatterns(doc) {
  const orig = patternSources(doc.original)
  return (doc.patterns || []).map((pattern) => {
    const record = doc.importedPatterns?.get(pattern.id) || orig.get(pattern.id)
    check(record, '缺少图案原始数据，无法无损导出')
    return { pattern, record, ...patternInfo(record) }
  })
}
export function describePatterns(doc) {
  return doc.patterns?.map((p, i) =>
    patternSummary({ pattern: p, depth: (p.samples?.BYTES_PER_ELEMENT || 1) * 8 }, i),
  )
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
export function verifyPatterns(before, after) {
  if (!before.importedPatterns?.size) return
  const actual = patternSources(after.original)
  const expected = patternSources(before.original)
  for (const [id, r] of before.importedPatterns) expected.set(id, r)
  for (const [id, r] of expected) {
    const match = actual.get(id)
    check(
      match?.key === r.key && same(r.data, match.data),
      '保存前检查发现图案色版或原始记录发生变化，已保留原稿',
    )
  }
}
export function addPatterns(doc, entries) {
  check(entries?.length > 0, '没有可导入的图案')
  const current = new Map((doc.patterns || []).map((p) => [p.id, p]))
  const imported = new Map(doc.importedPatterns)
  let pixels = Array.from(current.values()).reduce((n, p) => n + p.bounds.w * p.bounds.h, 0)
  let nativeBytes = Array.from(current.values()).reduce((sum, p) => sum + (p.samples?.byteLength || 0), 0)
  let originals
  let active
  for (const { pattern, record } of entries) {
    const id = pattern.id
    check(id && record?.data, '图案数据不完整')
    const old = current.get(id)
    if (old) {
      const prior = imported.get(id) || (originals ??= patternSources(doc.original)).get(id)
      check(
        prior && same(unframePattern(prior), unframePattern(record)),
        '图案标识冲突，已保留文档和外部原件',
      )
    } else {
      pixels += pattern.bounds.w * pattern.bounds.h
      nativeBytes += pattern.samples?.byteLength || 0
      check(nativeBytes <= patternSampleBudget, '高精度图案总量过大，请分批导入')
      check(pixels <= 32 * 1024 * 1024 && current.size < 4096, '文档内图案过多，请分批使用较小的预设集')
      imported.set(id, { ...record, key: patternTable(doc) })
      current.set(id, pattern)
    }
    active = id
  }
  doc.activePattern = active
  doc.importedPatterns = imported
  doc.patterns = Array.from(current.values())
}
// Live property sliders can request the same native planes dozens of times.
// Keep only a weak reference to the last conversion of an immutable preset.
const convertedPatterns = new WeakMap()
function convertPreset(ref, depth) {
  const cached = convertedPatterns.get(ref)?.deref()
  if (cached?.depth === depth) return cached
  const pixels = ref.samples || ref.data,
    { w, h } = ref.bounds
  const Type = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array
  check(Type.BYTES_PER_ELEMENT * pixels.length <= patternSampleBudget, '图案转换所需内存过大，请缩小图案')
  const data = new Type(pixels.length),
    max = patternMax(pixels),
    out = patternMax(data)
  for (let i = 0; i < data.length; i++) {
    const value = pixels[i] / max
    data[i] = depth === 32 ? value : Math.round(Math.fround(Math.max(0, Math.min(1, value)) * out))
  }
  const name = (ref.name || '图案').slice(0, 1000).replace(/[\uD800-\uDBFF]$/, '') + ' · ' + depth + ' 位'
  const entry = makePattern(w, h, data, name)
  if (typeof WeakRef !== 'undefined') convertedPatterns.set(ref, new WeakRef(entry))
  return entry
}
// Photoshop converts a foreign-depth preset on the first fill adjustment.
// Retain the source record for lossless export and other layers. Never replace
// a shared preset in-place, even if only one layer currently references it.
export function patternForEdit(doc, paint, old) {
  if (old?.type !== 'pattern' || paint?.type !== 'pattern' || paint === old) return paint
  if (
    paint.id === old.id &&
    paint.scale === (old.scale ?? 1) &&
    paint.angle === (old.angle ?? 0) &&
    paint.phase.x === (old.phase?.x ?? 0) &&
    paint.phase.y === (old.phase?.y ?? 0) &&
    patternLinked(paint) === patternLinked(old)
  )
    return old
  const ref = doc.patterns.find((p) => p.id === paint.id)
  const pixels = ref.samples || ref.data
  const depth = doc.depth || 8
  if (!pixels || pixels.BYTES_PER_ELEMENT * 8 === depth || ![8, 16, 32].includes(depth)) return paint
  const copy = ensurePatternVariant(doc, convertPreset(ref, depth))
  return { ...paint, id: copy.id, name: copy.name }
}
// Reuse by content after reopening, when the native PAT identifier is the
// only lasting handle. Never rewrite a shared source or change the chosen PAT.
export function ensurePatternVariant(doc, entry, forFill = false) {
  const depth = doc.depth || 8
  if (forFill && entry.depth !== depth && [8, 16, 32].includes(depth))
    entry = convertPreset(entry.pattern, depth)
  const {
    name,
    bounds: { w, h },
  } = entry.pattern
  const data = entry.pattern.samples || entry.pattern.data
  let copy = doc.patterns.find(
    (p) =>
      p.name === name &&
      p.bounds.w === w &&
      p.bounds.h === h &&
      (p.samples || p.data)?.BYTES_PER_ELEMENT === data.BYTES_PER_ELEMENT &&
      same(p.samples || p.data, data),
  )
  if (!copy) {
    const active = doc.activePattern
    addPatterns(doc, [entry])
    doc.activePattern = active
    copy = entry.pattern
  }
  return copy
}
export function patternCommand(doc, o, { locate }) {
  if (o.action === 'import') {
    const library = o.library ?? readPAT(o.bytes)
    const rows =
      o.index == null
        ? library.entries
        : [library.entries[number(o.index, 0, library.entries.length - 1, true)]]
    addPatterns(doc, rows)
  } else if (o.action === 'define') {
    const l = o.id != null ? locate(doc, o.id).l : undefined
    addPatterns(doc, [definePattern(doc, o, l)])
  } else throw Error('图案操作需要 define、import 或 smooth')
}
export function patternLayer(d, o, { command, locate }) {
  let id = o.id
  const fields = {
    patternId: o.patternId,
    patternAngle: o.angle,
    patternScale: o.scale,
    patternX: o.x,
    patternY: o.y,
    patternLinked: o.linked,
  }
  if (id == null) {
    fields.patternId ??= d.activePattern ?? d.patterns?.at(-1)?.id
    check(fields.patternId, '请先定义或导入图案')
    id = command(d, {
      op: 'shape',
      kind: 'fill',
      name: o.name ?? '图案填充',
      above: o.above,
      maskSelection: !!o.selection,
      selection: o.selection,
      ...fields,
    })
  } else {
    check(o.above == null, '编辑图案填充时无法指定新位置')
    const layer = locate(d, id).l
    check(layer.vectorFill?.type === 'pattern', '请选择可编辑的图案图层')
    command(d, { op: 'editShape', id, ...fields })
    if (o.name != null) command(d, { op: 'set', id, name: o.name })
  }
  if (o.opacity != null || o.blendMode != null)
    command(d, { op: 'set', id, opacity: o.opacity, blendMode: o.blendMode })
  return id
}
