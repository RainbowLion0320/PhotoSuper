import { check, number } from './surface.js'
import { be16, be32 } from './resources.js'
import { planeBytes, concatBytes as join } from './channel-bytes.js'
import { encodePlane } from './merged.js'
import { samplePlan, changeCoverage } from './mode-samples.js'
import { profileOf } from './color-profile.js'
import { serializeMetadata } from './channels.js'
import { paletteData } from './color-table.js'
import { indexedSamples } from './indexed-color.js'
import { duoPlates } from './duotone.js'
import { bitmapSamples } from './mode-screen.js'
import { tiledPattern } from './pattern-sample.js'

export const flatMode = (mode) => ['Indexed', 'Bitmap', 'Multichannel'].includes(mode)
export function extraCount(doc, op, mode) {
  const n = doc.plates?.length ?? 0
  if (mode === 'Bitmap') return 0
  if (mode === 'Multichannel' && doc.mode !== 'Multichannel')
    return n + (doc.duotone?.inks.length ?? { RGB: 3, CMYK: 4, Lab: 3, Indexed: 3 }[doc.mode] ?? 1)
  return n
}
function pattern(doc, op) {
  if (op.dithering !== 'custom') return
  const value = op.patternId === '@last' ? (doc.activePattern ?? doc.patterns?.at(-1)?.id) : op.patternId
  const p = doc.patterns?.find((p) => p.id === value)
  check(p, '找不到自定网屏图案，请先定义图案')
  const get = tiledPattern(p, number(op.patternScale ?? 1, 0.01, 100), 0, 0, 0)
  const ink = []
  return (x, y) => {
    get(x, y, ink)
    return 1 - ink[3] + (ink[3] * (ink[0] * 0.2126 + ink[1] * 0.7152 + ink[2] * 0.0722)) / 255
  }
}
function metadata(edits, plates) {
  for (const [id, v] of serializeMetadata({ plates }, false)) edits.set(id, v)
}
function splitInks(s, src, doc, dst, op, edits, pack) {
  const { width: w, height: h } = s
  if (doc.mode === 'Multichannel')
    return src.list.map((_, i) => pack(changeCoverage(src.get(i), s.depth, dst.depth)))
  const spec = src.input.mode
  const model = spec === 'CMYK' ? 'CMYK' : spec === 'Lab' ? 'Lab' : spec === 'RGB' ? 'RGB' : 'Grayscale'
  const plan = samplePlan(src.input, { mode: model, depth: dst.depth, profile: src.input.profile }, op)
  const color = doc.duotone
    ? duoPlates(doc.duotone, src.colors[0], s.depth, dst.depth)
    : plan.colors(src.colors, w, h, {
        alpha: src.alpha,
        matte: s.hasMergedAlpha,
        associate: !!src.alpha,
      })
  const plates = doc.plates ?? []
  const ids = new Set(plates.map((p) => p.id))
  let seq = 1
  function fresh(name, color, kind = 'spot') {
    while (ids.has(seq)) seq++
    return { id: seq++, kind, name, color, opacity: 1 }
  }
  const process = doc.duotone
    ? doc.duotone.inks.map((ink) => fresh(ink.name, ink.color))
    : model === 'Lab'
      ? [fresh('L', '#000000'), fresh('a', '#db2c6a'), fresh('b', '#f5c945')]
      : model === 'Grayscale'
        ? [fresh('黑', '#000000')]
        : [
            fresh('青', '#00afdb'),
            fresh('洋红', '#ed1687'),
            fresh('黄', '#ffdf00'),
            fresh('黑', '#000000'),
          ].slice(0, color.length)
  const list = color.map(pack)
  if (src.alpha) {
    process.push(fresh('透明度', '#ff0000', 'protected'))
    list.push(pack(plan.coverage(src.alpha)))
  }
  metadata(edits, [...process, ...plates])
  for (let i = src.first; i < src.list.length; i++)
    list.push(pack(changeCoverage(src.get(i), s.depth, dst.depth)))
  return list
}
export function fixedComposite(s, src, doc, dst, op, edits) {
  check(op.flatten || !s.records.length, '此目标不能存储图层。请明确使用 flatten 生成合并副本')
  check(!op.dropChannels || dst.mode === 'Bitmap', '只有位图转换可以移除附加通道')
  const { width: w, height: h, psb } = s,
    { depth, mode } = dst
  const row = Math.ceil((w * depth) / 8),
    codec = depth === 8 ? 1 : 0
  const pack = (p) => encodePlane(planeBytes(p, depth, w, h), row, h, psb, codec)
  const output = { codec, trailing: src.trailing, alpha: false, modeData: be32(0) }
  if (mode === 'Multichannel') return { ...output, list: splitInks(s, src, doc, dst, op, edits, pack) }
  const bitmap = mode === 'Bitmap'
  const target =
    mode === 'Duotone'
      ? dst
      : bitmap
        ? { mode: 'Grayscale', depth: 8, profile: profileOf('sgray') }
        : { mode: 'RGB', depth: 8, profile: dst.profile }
  const plan = samplePlan(src.input, target, { ...op, dither: false })
  const color = plan.colors(src.colors, w, h, { alpha: src.alpha, matte: s.hasMergedAlpha, associate: false })
  const alpha = src.alpha ? plan.coverage(src.alpha) : null
  if (mode === 'Duotone') {
    const gray = color[0]
    if (alpha)
      for (let i = 0; i < gray.length; i++) gray[i] = Math.round(255 + ((gray[i] - 255) * alpha[i]) / 255)
    if (s.hasMergedAlpha) metadata(edits, doc.plates ?? [])
    const list = [pack(gray)]
    for (let i = src.first; i < src.list.length; i++)
      list.push(pack(changeCoverage(src.get(i), s.depth, depth)))
    return { ...output, list }
  }
  if (bitmap) {
    check(op.dropChannels || !doc.plates?.length, '1 位位图无法保留附加色版，请明确同意移除附加通道')
    if (doc.plates?.length || s.hasMergedAlpha) metadata(edits, [])
    const gray = color[0]
    if (alpha)
      for (let i = 0; i < gray.length; i++) gray[i] = Math.round(255 + ((gray[i] - 255) * alpha[i]) / 255)
    const values = bitmapSamples(gray, w, h, op, doc.resolution || 72, pattern(doc, op))
    return { ...output, list: [pack(values)] }
  }
  const { table, indices } = indexedSamples(color, alpha, w, h, op)
  edits.set(1046, be16(table.palette.length))
  edits.set(1047, table.transparent == null ? null : be16(table.transparent))
  if (s.hasMergedAlpha) metadata(edits, doc.plates ?? [])
  const list = [pack(indices)]
  for (let i = src.first; i < src.list.length; i++)
    list.push(pack(changeCoverage(src.get(i), s.depth, depth)))
  output.modeData = join([be32(768), paletteData(table)])
  return { ...output, list }
}
