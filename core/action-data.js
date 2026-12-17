import { check } from './surface.js'

// Accept comma or tab separated UTF-8 tables. Do not interpret spreadsheet
// formulas. Preserve quoted commas, embedded newlines and meaningful spaces.
export function dataRows(text, { maxRows = 256, maxColumns = 256, maxChars = 2_000_000 } = {}) {
  check(
    typeof text === 'string' && text.length > 0 && text.length <= maxChars,
    '数据表为空或超过 ' + maxChars / 10000 + ' 万字符',
  )
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const sep = src.split('\n', 1)[0].includes('\t') ? '\t' : ','
  const table = []
  let row = [],
    token = '',
    open = false,
    closing = false
  function end() {
    row.push(token)
    check(row.length <= maxColumns, '数据表最多包含 ' + maxColumns + ' 列')
    token = ''
    closing = false
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (open) {
      if (c !== '"') token += c
      else if (src[i + 1] === '"') {
        token += '"'
        i++
      } else {
        open = false
        closing = true
      }
    } else if (c === sep) end()
    else if (c === '\n') {
      if (token.length || row.length || closing) {
        end()
        table.push(row)
      }
      check(table.length <= maxRows + 1, '请将数据集拆分为每次最多 ' + maxRows + ' 行')
      row = []
    } else if (c === '"' && !token && !closing) open = true
    else {
      check(c !== '"' && !closing, '请检查数据表中的引号和分隔符')
      token += c
    }
  }
  check(!open, '数据表引号没有闭合')
  if (row.length || token.length || closing) {
    end()
    table.push(row)
  }
  check(table.length >= 2 && table.length <= maxRows + 1, '数据表需要表头及 1 到 ' + maxRows + ' 行数据')
  const header = table.shift().map((k) => k.trim())
  check(
    header.every((k) => k && !['__proto__', 'constructor', 'prototype'].includes(k)) &&
      new Set(header).size === header.length,
    '表头为空、重名或含无效列名',
  )
  return table.map((cells, i) => {
    check(cells.length === header.length, '请检查数据表第 ' + (i + 2) + ' 行的列数')
    return Object.fromEntries(header.map((k, n) => [k, cells[n]]))
  })
}
function field(value, initial, key) {
  if (typeof initial === 'string') return value
  const text = value.trim()
  if (typeof initial === 'number') {
    check(
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) && Number.isFinite(Number(text)),
      key + ' 应为数字',
    )
    return Number(text)
  }
  check(/^(true|false|1|0|是|否)$/i.test(text), key + ' 应为 true 或 false')
  return /^(true|1|是)$/i.test(text)
}
export function dataJobs(text, defaults) {
  return dataRows(text).map((row, i) => {
    const fields = {}
    for (const [key, value] of Object.entries(row)) {
      if (key === '$name' || key === '$input') continue
      check(Object.hasOwn(defaults, key), '未定义的数据列 · ' + key)
      fields[key] = field(value, defaults[key], key)
    }
    return {
      params: fields,
      name: row.$name || '版本 ' + (i + 1),
      ...(row.$input ? { input: row.$input } : {}),
    }
  })
}
export function sampleTable(params) {
  const cells = (list) => list.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(',')
  return (
    cells(['$name', ...Object.keys(params)]) + '\r\n' + cells(['版本 1', ...Object.values(params)]) + '\r\n'
  )
}
