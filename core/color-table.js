// ACT uses packed RGB triples. PSD mode data uses three 256-byte planes.
import { check, number } from './surface.js'
import { parseHex, hexColor } from './colors.js'
import { view } from './resources.js'

export function colorTable(colors, transparent) {
  check(Array.isArray(colors) && colors.length >= 1 && colors.length <= 256, '颜色表需要 1 至 256 个颜色')
  const palette = colors.map((c) => {
    if (typeof c === 'string') return parseHex(c)
    check(
      ['r', 'g', 'b'].every((k) => Number.isInteger(c?.[k]) && c[k] >= 0 && c[k] <= 255),
      '颜色表包含无效的 RGB 值',
    )
    return { r: c.r, g: c.g, b: c.b }
  })
  if (transparent != null) number(transparent, 0, colors.length - 1, true)
  return { palette, transparent: transparent ?? undefined }
}
export function currentTable(doc) {
  check(doc.mode === 'Indexed' && doc.palette?.length, '请选择索引颜色文档')
  const size = doc.paletteSize || doc.palette.length
  return colorTable(
    doc.palette.slice(0, size),
    doc.transparencyIndex < 256 ? doc.transparencyIndex : undefined,
  )
}
export function tableInfo(table) {
  return { colors: table.palette.map(hexColor), transparent: table.transparent }
}
export function readAct(bytes) {
  check(bytes instanceof Uint8Array && [768, 772].includes(bytes.length), 'ACT 应为 768 或 772 字节')
  const v = view(bytes),
    extended = bytes.length === 772
  const count = extended ? v.getUint16(768) || 256 : 256
  const index = extended ? v.getUint16(770) : 65535
  number(count, 1, 256, true)
  const colors = Array.from({ length: count }, (_, i) => ({
    r: bytes[3 * i],
    g: bytes[3 * i + 1],
    b: bytes[3 * i + 2],
  }))
  return { ...colorTable(colors, index === 65535 ? undefined : index), original: bytes }
}
export function writeAct(table) {
  const { palette, transparent } = colorTable(table.palette, table.transparent)
  const extended = palette.length < 256 || transparent != null || table.original?.length === 772
  const result = new Uint8Array(extended ? 772 : 768)
  if (table.original) result.set(table.original.subarray(0, 768))
  palette.forEach(({ r, g, b }, i) => result.set([r, g, b], i * 3))
  if (extended) {
    const v = view(result)
    v.setUint16(768, palette.length)
    v.setUint16(770, transparent ?? 65535)
  }
  return result
}
export function paletteData(table, before) {
  const data = new Uint8Array(768)
  if (before?.length === 768) data.set(before)
  for (const [i, c] of table.palette.entries()) {
    data[i] = c.r
    data[256 + i] = c.g
    data[512 + i] = c.b
  }
  return data
}
