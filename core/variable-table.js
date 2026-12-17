// Data sets use the same CSV parser as recorded actions. No interpolation,
// expression evaluation, or file lookup is performed while reading a table.
import { dataRows } from './action-data.js'
import { check } from './surface.js'

export const dataPolicies = ['current', 'all', 'none']
export const variableTypes = ['visibility', 'text', 'pixel']
export const placements = ['fit', 'fill', 'asIs', 'conform']
export const horizontal = ['left', 'center', 'right']
export const vertical = ['top', 'middle', 'bottom']
export function xmlString(s, max = 65535) {
  check(
    typeof s === 'string' &&
      s.length <= max &&
      !/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(s),
    '变量内容过长或含无法存入 XML 的字符',
  )
  return s.replace(/\r\n?/g, '\n')
}
export function variableName(name) {
  check(
    typeof name === 'string' &&
      name.length <= 255 &&
      /^[\p{L}_:][\p{L}\p{N}\p{M}_:.-]*$/u.test(name) &&
      !['__proto__', 'constructor', 'prototype', 'xmlns'].includes(name),
    '变量名应以字母、下划线或冒号开头，不能含空格或保留字',
  )
  return name
}
export function dataSetName(value) {
  const name = xmlString(value, 1024)
  check(name.trim() && !name.includes('\n'), '数据组名称不能为空或换行')
  return name
}
export function bindingFor(binding) {
  const { id, type } = binding,
    name = variableName(binding.name)
  check(Number.isInteger(id) && id >= 1 && id <= 0xffffffff, '变量需要有效的图层编号')
  check(variableTypes.includes(type), '不支持的变量类型')
  const entry = { name, type, id }
  const { method = 'fit', align = 'center', valign = 'middle', clip = false } = binding
  if (type === 'pixel') {
    check(
      placements.includes(method) &&
        horizontal.includes(align) &&
        vertical.includes(valign) &&
        typeof clip === 'boolean',
      '像素替换的位置或缩放选项无效',
    )
    check(!clip || method === 'asIs' || method === 'fill', '仅填充或原始大小能裁剪到边界框')
    Object.assign(entry, { method, align, valign, clip })
  }
  return entry
}
export function columns(bindings) {
  const names = new Map(),
    links = new Set()
  check(bindings.length <= 4096, '变量绑定过多')
  for (const b of bindings) {
    check(!names.has(b.name) || names.get(b.name) === b.type, '同名变量的类型不一致 · ' + b.name)
    const link = b.id + '-' + b.type
    check(!links.has(link), '同一图层每种变量只能定义一次')
    links.add(link)
    names.set(b.name, b.type)
  }
  check(names.size <= 256, '每份模板最多可编辑 256 个变量')
  return names
}
export function variableValue(type, value, name) {
  if (type === 'visibility') {
    if (typeof value === 'boolean') return value
    if (typeof value === 'string' && /^(true|false|1|0|是|否|显示|隐藏)$/i.test(value.trim()))
      return /^(true|1|是|显示)$/i.test(value.trim())
    throw Error(name + ' 应为 true 或 false')
  }
  check(typeof value === 'string', name + ' 需要' + (type === 'text' ? '文字' : '图片文件名'))
  return xmlString(value, type === 'text' ? 65535 : 8192)
}
export function orderedRows(bindings, sets) {
  const spec = columns(bindings),
    used = new Set()
  check(sets.length <= 4096 && spec.size * sets.length <= 100000, '数据组过多，请拆分模板')
  check(!sets.length || spec.size, '请先定义变量')
  let size = 0
  return sets.map((row) => {
    const name = dataSetName(row.name)
    check(!used.has(name), '数据组名称重复 · ' + name)
    used.add(name)
    const values = row.values
    check(values && typeof values === 'object' && !Array.isArray(values), '数据组缺少内容')
    for (const key of Object.keys(values)) check(spec.has(key), '表中出现未定义变量 · ' + key)
    return {
      name,
      values: Object.fromEntries(
        [...spec].map(([k, type]) => {
          check(Object.hasOwn(values, k), name + ' 缺少变量 · ' + k)
          const value = variableValue(type, values[k], k)
          size += k.length + String(value).length
          check(size <= 4000000, '变量数据超过可编辑上限')
          return [k, value]
        }),
      ),
    }
  })
}
export function decodeTable(input) {
  let b = input
  if (!(input instanceof Uint8Array)) b = new Uint8Array(input)
  const little = b[0] === 255 && b[1] === 254,
    big = b[0] === 254 && b[1] === 255
  try {
    return new TextDecoder(little ? 'utf-16le' : big ? 'utf-16be' : 'utf-8', { fatal: true }).decode(b)
  } catch {
    throw Error('请将表格另存为 UTF-8 或带字节序标记的 UTF-16')
  }
}
export function importVariableTable(bindings, text, { firstColumn = false, existing = [] } = {}) {
  const rows = dataRows(text, { maxRows: 4096, maxColumns: 257, maxChars: 4000000 })
  const spec = columns(bindings)
  const first = Object.keys(rows[0])[0]
  const skip = first === '$name' || (firstColumn && !spec.has(first))
  const next = rows.map((row, i) => {
    const name = firstColumn || first === '$name' ? row[first] : '数据组 ' + (i + 1 + existing.length)
    const values = { ...row }
    if (skip) delete values[first]
    return { name, values }
  })
  return orderedRows(bindings, [...existing, ...next])
}
export function variableTable({ bindings, sets }, { delimiter = ',', names = false } = {}) {
  check(delimiter === ',' || delimiter === '\t', '仅支持逗号或制表符')
  const keys = [...columns(bindings).keys()]
  check(keys.length, '请先定义变量')
  const cells = (list) =>
    list.map((v) => '"' + String(v).replaceAll('"', '""').replace(/\r?\n/g, '\r\n') + '"').join(delimiter)
  return (
    '\ufeff' +
    [
      cells(names ? ['$name', ...keys] : keys),
      ...sets.map((r) => cells([...(names ? [r.name] : []), ...keys.map((k) => r.values[k])])),
    ].join('\r\n') +
    '\r\n'
  )
}
