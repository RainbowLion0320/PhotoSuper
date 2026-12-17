import { check } from './surface.js'
import { view, be32 } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import {
  readDescriptor,
  patchDescriptor,
  replaceField,
  descriptorField,
  tagData,
} from './descriptor-bytes.js'
import { parseEngine, writeEngine } from './engine-source.js'
import { offsetMap, runIndex } from './text-style.js'

export function engineRuns(oldLengths, newLengths, previous, text, paragraph = false, units) {
  const space = runIndex(oldLengths, previous.length)
  const refs = units?.length === text.length ? units : offsetMap(previous, text)
  const rows = []
  let position = 0
  for (let i = 0; i < newLengths.length; i++) {
    const length = newLengths[i]
    let start = position
    position += length
    for (let end = start + 1; end <= position; end++) {
      if (
        end === position ||
        (!paragraph && space[refs[end]] !== space[refs[start]]) ||
        (paragraph && text[end - 1] === '\r')
      ) {
        if (end > start) rows.push({ old: space[refs[start]] ?? 0, fresh: i, length: end - start })
        start = end
      }
    }
  }
  check(position === text.length, '文字样式与字符数不一致')
  return rows
}
function mergeEngine(before, after, units) {
  const a = before.EngineDict,
    b = after.EngineDict
  check(a?.Editor && b?.Editor, '缺少原文字排版模型')
  const previous = a.Editor.Text,
    text = b.Editor.Text
  const fonts = [...(before.ResourceDict?.FontSet || [])]
  const fontMap = after.ResourceDict.FontSet.map((font) => {
    let i = fonts.findIndex((f) => f.Name === font.Name && (f.Synthetic || 0) === (font.Synthetic || 0))
    if (i < 0) {
      i = fonts.length
      fonts.push(font)
    }
    return i
  })
  const remapFeatures = (features) => {
    if (!features || features.Font == null) return features
    const Font = fontMap[features.Font]
    check(Font != null, '字体引用超出字体列表')
    return { ...features, Font }
  }
  function patch(key, paragraph) {
    const old = a[key] || {},
      next = b[key]
    const group = engineRuns(old.RunLengthArray || [], next.RunLengthArray, previous, text, paragraph, units)
    const RunArray = group.map(({ old: i, fresh: j }) => {
      const row = old.RunArray?.[i] || {},
        out = next.RunArray[j]
      if (paragraph) {
        const para = row.ParagraphSheet
        return {
          ...out,
          ...row,
          ParagraphSheet: {
            ...out.ParagraphSheet,
            ...para,
            Properties: { ...para?.Properties, ...out.ParagraphSheet.Properties },
          },
        }
      }
      const sheet = row.StyleSheet
      return {
        ...out,
        ...row,
        StyleSheet: {
          ...sheet,
          StyleSheetData: { ...sheet?.StyleSheetData, ...remapFeatures(out.StyleSheet.StyleSheetData) },
        },
      }
    })
    return { ...old, RunArray, RunLengthArray: group.map((g) => g.length) }
  }
  const shape = a.Rendered?.Shapes?.Children?.[0]
  const newShape = b.Rendered?.Shapes?.Children?.[0]
  let rendered = a.Rendered || b.Rendered
  if (newShape && shape) {
    const original = shape.Cookie?.Photoshop || {}
    const updated = newShape.Cookie?.Photoshop || {}
    const props = { ...original, ...updated, Base: { ...original.Base, ...updated.Base } }
    if (updated.ShapeType === 0) delete props.BoxBounds
    if (updated.ShapeType === 1) delete props.PointBase
    const children = [...a.Rendered.Shapes.Children]
    children[0] = {
      ...shape,
      ShapeType: newShape.ShapeType,
      Procession: newShape.Procession,
      Cookie: { ...shape.Cookie, Photoshop: props },
    }
    rendered = {
      ...a.Rendered,
      Shapes: {
        ...a.Rendered.Shapes,
        WritingDirection: b.Rendered.Shapes.WritingDirection,
        Children: children,
      },
    }
  } else if (newShape) rendered = b.Rendered
  const EngineDict = {
    ...a,
    Editor: { ...a.Editor, Text: text },
    ParagraphRun: patch('ParagraphRun', true),
    StyleRun: patch('StyleRun', false),
    AntiAlias: b.AntiAlias,
    UseFractionalGlyphWidths: b.UseFractionalGlyphWidths,
    Rendered: rendered,
  }
  const result = { ...before, EngineDict, ResourceDict: { ...before.ResourceDict, FontSet: fonts } }
  if (before.DocumentResources?.FontSet) {
    const originals = before.DocumentResources.FontSet
    const entries = fonts.map((font, i) => (originals[i]?.Name === font.Name ? originals[i] : font))
    if (originals.length > fonts.length) entries.push(...originals.slice(fonts.length))
    result.DocumentResources = { ...before.DocumentResources, FontSet: entries }
  }
  return result
}
function typeParts(bytes, block) {
  const data = bytes.subarray(block.data, block.end)
  const descriptor = readDescriptor(data, 52)
  const warp = readDescriptor(data, descriptor.end + 2)
  check(warp.end + 16 <= data.length, '文字边界数据截断')
  return { data, descriptor, warp }
}
// A Photoshop edit of a local TySh may create a temporary Txt2 index.
// The old engine markers, rather than the existence of an index, determine
// whether Photoshop continues to use that story on the next open.
function oldEngine(desc) {
  const flag = desc.at('oldText')
  const age = desc.at('oldTextAge')
  return (
    (flag?.type === 'bool' && flag.payload[0] === 1) ||
    (age?.type === 'enum' && String.fromCharCode(...age.payload.subarray(-4)) === 'ate1')
  )
}
export function legacyTypeLayer(bytes, record) {
  const tag = record?.blocks.find((t) => t.key === 'TySh')
  if (!tag) return false
  try {
    return oldEngine(readDescriptor(bytes.subarray(tag.data, tag.end), 52))
  } catch {
    // An unknown descriptor must not prevent opening its cached image.
    return false
  }
}
export function mergeTypeBlock(original, old, fresh, next, units, requireStory = false) {
  const src = typeParts(original, old),
    dst = typeParts(fresh, next)
  const edits = new Map()
  // Keeping ate1 on conversion makes Photoshop reset TextIndex to -1
  // at the next save, discarding paths and changing optical to metrics.
  if ((requireStory || dst.descriptor.at('TxPT')) && oldEngine(src.descriptor)) {
    edits.set('oldText', null)
    edits.set('oldTextAge', null)
  }
  for (const key of [
    'Txt ',
    'Ornt',
    'AntA',
    'bounds',
    'boundingBox',
    'TextIndex',
    'TxPT',
    'TxPR',
    'TxMP',
    'VAlign',
  ]) {
    const n = dst.descriptor.at(key)
    if (n) edits.set(key, n.bytes)
    else if (['TxPT', 'TxPR', 'TxMP'].includes(key)) edits.set(key, null)
  }
  const prior = src.descriptor.at('EngineData'),
    latest = dst.descriptor.at('EngineData')
  check(latest?.type === 'tdta', '缺少文字引擎记录')
  if (prior) {
    check(prior.type === 'tdta', '原文字引擎数据类型异常')
    const before = parseEngine(prior.payload.subarray(4))
    const after = parseEngine(latest.payload.subarray(4))
    const bytes = writeEngine(mergeEngine(before, after, units))
    edits.set('EngineData', replaceField(prior, concatBytes([be32(bytes.length), bytes])))
  } else edits.set('EngineData', latest.bytes)
  const warpEdits = new Map()
  for (const item of dst.warp.items) {
    if (
      item.key === 'bounds' &&
      item.child?.items.some((v) => v.type === 'UntF' && view(v.payload).getFloat64(4) !== 0)
    )
      warpEdits.set(item.key, item.bytes)
    if (
      ['warpStyle', 'warpValue', 'warpPerspective', 'warpPerspectiveOther', 'warpRotate'].includes(item.key)
    )
      warpEdits.set(item.key, item.bytes)
  }
  const tail = src.data.subarray(src.warp.end + 16)
  const body = concatBytes([
    dst.data.subarray(0, 52),
    patchDescriptor(src.descriptor, edits),
    src.data.subarray(src.descriptor.end, src.descriptor.end + 2),
    patchDescriptor(src.warp, warpEdits),
    dst.data.subarray(dst.warp.end, dst.warp.end + 16),
    ...(tail.some((x) => x !== 0) ? [tail] : []),
  ])
  return tagData('TySh', body)
}
// Moving a layer or remapping an editor needs no text shaping or replacement
// of the original engine dictionary and glyph pixels.
export function patchTypeHeader(bytes, block, transform, index) {
  const span = bytes.subarray(block.start, block.end)
  const copy = new Uint8Array(span)
  const data = copy.subarray(block.data - block.start)
  const v = view(data)
  check(v.getUint16(0) === 1 && v.getUint16(50) === 50, '文字图层版本不受支持')
  if (transform) {
    check(transform.length === 6 && transform.every(Number.isFinite), '无效文字变换')
    for (let j = 0; j < 6; j++) v.setFloat64(2 + 8 * j, transform[j])
  }
  if (index != null) {
    const desc = readDescriptor(data, 52),
      field = desc.at('TextIndex')
    if (field?.type === 'long') v.setInt32(field.data, index)
    else {
      const edits = new Map([['TextIndex', descriptorField('TextIndex', 'long', be32(index))]])
      return tagData(
        'TySh',
        concatBytes([data.subarray(0, 52), patchDescriptor(desc, edits), data.subarray(desc.end)]),
      )
    }
  }
  return copy
}
