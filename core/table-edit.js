// Color Table edits change the meanings of existing indices. Never paint
// pixels back through the nearest-color mapper just to change a swatch.
import { check, number } from './surface.js'
import { currentTable, colorTable, paletteData } from './color-table.js'
import { parseHex } from './colors.js'
import { be16, resourceSection } from './resources.js'
import { scanPSD } from './preserve.js'
import { compositePlanes, unpackRows } from './merged.js'
import { concatBytes as join } from './channel-bytes.js'

export function tableChange(d, o, { openDocument, saveDocument }) {
  const prior = currentTable(d)
  check(o.palette || o.changes?.length || o.transparent != null, '请指定颜色表、透明索引或颜色更改')
  const index =
    o.transparent == null
      ? o.palette
        ? undefined
        : prior.transparent
      : o.transparent === -1
        ? undefined
        : o.transparent
  const target = colorTable(o.palette ?? prior.palette, index)
  for (const change of o.changes ?? [])
    target.palette[number(change.index, 0, target.palette.length - 1, true)] = parseHex(change.color)
  const source = saveDocument(d),
    s = scanPSD(source)
  check(!s.records.length && !s.ambiguous && s.mode === 2 && s.resources === 798, '索引颜色表结构异常')
  if (target.palette.length < prior.palette.length) {
    const plane = compositePlanes(source, s).list[0]
    const values = unpackRows(plane, s.width, s.height, s.psb)
    check(
      !values.some((v) => v >= target.palette.length),
      '颜色表太短，无法表示原有索引。请在「图像 → 模式」重新量化。',
    )
  }
  const changes = new Map([
    [1046, be16(target.palette.length)],
    [1047, index == null ? null : be16(index)],
  ])
  const bytes = join([
    source.subarray(0, 30),
    paletteData(target, source.subarray(30, 798)),
    ...resourceSection(source, s, changes),
    source.subarray(s.layerMask),
  ])
  const out = openDocument(bytes)
  check(out.compatibility.editable && out.paletteSize === target.palette.length, '无法读回索引颜色表')
  check(out.transparencyIndex === index, '透明索引不一致')
  out.selection = d.selection
  out.previousSelection = d.previousSelection
  out.inputOriginal = d.inputOriginal ?? source
  out.conversion = {
    ...d.conversion,
    from: d.conversion?.from ?? 'Indexed',
    to: 'Indexed',
    depth: 8,
    tableEdited: true,
  }
  return out
}
