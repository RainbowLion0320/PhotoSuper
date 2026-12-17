import { analysisSummary } from './analysis-record.js'
import { defaultScale, measureData } from './measurements.js'
import { check } from './surface.js'

export function analysisReport(doc, opts = {}) {
  const kind = opts.kind || 'overview',
    scale = opts.scale || doc.measureScale || defaultScale
  check(!opts.points || ['sampler', 'ruler'].includes(kind), 'points 仅用于标尺或取样器')
  check(!opts.scale || ['selection', 'ruler'].includes(kind), '自定义比例需要选区或标尺')
  if (kind === 'overview') return { kind, ...analysisSummary(doc, true) }
  if (kind === 'log') return { kind, rows: doc.measureLog || [] }
  if (kind === 'notes') return { kind, rows: analysisSummary(doc, true).notes }
  const rows = measureData(doc, opts)
  return { kind, scale, rows }
}
function expand(item) {
  const result = {}
  function visit(values, prefix = '') {
    for (const [k, v] of Object.entries(values)) {
      if (v == null) continue
      const name = prefix + k
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) result[name + '_' + i] = v[i]
      } else if (typeof v === 'object') visit(v, k === 'row' ? '' : name + '.')
      else result[name] = v
    }
  }
  visit(item)
  return result
}
function escapeValue(value, delimiter) {
  if (value === undefined) return ''
  if (typeof value !== 'string') return String(value)
  // Neutralize formula-like cells for spreadsheet applications. The JSON
  // version retains the exact source text, including initial punctuation.
  let s = value
  if (/^[\s\u0000-\u001f]*[=@+\-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s
  return s.includes(delimiter) || /[\r\n"]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
}
export function reportBytes(report, format = 'json') {
  const encode = (s) => new TextEncoder().encode(s)
  if (format === 'json') return encode(JSON.stringify(report, null, 2) + '\n')
  check(['csv', 'tsv', 'txt'].includes(format), '请选择 JSON、CSV 或制表符分隔格式')
  const delimiter = format === 'csv' ? ',' : '\t'
  let rows = report.rows
  if (report.kind === 'overview') {
    rows = [
      ...report.notes.map((n) => ({ type: 'note', ...n })),
      ...report.groups.flatMap((g) =>
        g.points.map((p, i) => ({ type: 'count', group: g.index, name: g.name, index: i + 1, ...p })),
      ),
      ...report.samplers.map((s, i) => ({ type: 'sampler', index: i + 1, ...s })),
      ...(report.ruler || []).map((p, i) => ({ type: 'ruler', index: i + 1, ...p })),
    ]
  }
  check(rows.length, '没有可以导出的测量数据')
  const data = rows.map((row) => expand({ ...(report.scale && { scale: report.scale }), ...row }))
  const keys = Array.from(new Set(data.flatMap(Object.keys)))
  check(data.length * keys.length <= 6000000, '导出表格过大，请选择 JSON')
  const line = (row) => keys.map((k) => escapeValue(row[k], delimiter)).join(delimiter)
  return encode('\ufeff' + keys.join(delimiter) + '\r\n' + data.map(line).join('\r\n') + '\r\n')
}
