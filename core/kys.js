import { SaxesParser } from 'saxes'
import { mappedCommand, kysBindings } from './kys-map.js'
import { shortcutKey, kysKey } from './shortcut-key.js'

const root = 'photoshop-keyboard-shortcuts'
const enc = new TextEncoder()
const escape = (v) =>
  v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fail = (msg) => {
  throw Error('KYS · ' + msg)
}
const max = 2 * 1024 * 1024

// Keep ranges in the original Unicode string, including the BOM and CR/LF.
// The XML serves as a template, never as a path, URL, script or command name.
export function readKys(input) {
  if ((typeof input === 'string' ? input.length : input?.byteLength) > max) fail('文件超过 2 MiB')
  const source =
    typeof input === 'string'
      ? input
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input)
  if (enc.encode(source).length > max) fail('文件超过 2 MiB')
  const parser = new SaxesParser(),
    stack = [],
    records = [],
    unsupported = [],
    scopes = []
  let header,
    end,
    platform,
    count = 0
  parser.on('doctype', () => fail('不能包含文档类型或外部实体'))
  parser.on('processinginstruction', () => fail('不能包含处理指令'))
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && !/^utf-?8$/i.test(encoding)) fail('仅接受 UTF-8')
  })
  parser.on('error', (e) => fail('XML 损坏 · ' + e.message.slice(0, 140)))
  parser.on('opentag', (t) => {
    if (++count > 16000 || stack.length >= 20) fail('XML 太复杂')
    const { name, attributes: a, isSelfClosing: empty } = t,
      begin = source.lastIndexOf('<', parser.position - 1)
    const node = { name, a, begin, open: parser.position, empty, text: '', keys: [] }
    if (!stack.length) {
      if (name !== root || a.version !== '4' || empty) fail('需要第 4 版 Photoshop 键盘快捷键文件')
      header = a
    } else if (stack.length === 1) {
      if (name === 'taskspace') scopes.push((a.name || '工作区').slice(0, 128))
    } else if (stack.length === 2 && stack[1].name === 'command' && name === 'shortcut') {
      stack[1].keys.push(node)
    } else if (
      (stack.length === 2 && stack[1].name === 'tool') ||
      (stack.length === 3 && stack[2].name === 'shortcut')
    ) {
      stack[1].complex = true
    }
    stack.push(node)
  })
  const text = (s) => {
    if (stack.length === 2 || stack.length === 3) stack.at(-1).text += s
  }
  parser.on('text', text)
  parser.on('cdata', text)
  parser.on('closetag', () => {
    const n = stack.pop()
    n.end = parser.position
    n.close = n.empty ? n.open : source.lastIndexOf('<', n.end - 1)
    if (!stack.length) {
      end = n.close
      return
    }
    if (stack.length !== 1 || !['command', 'tool'].includes(n.name)) return
    const { a, name } = n,
      tool = name === 'tool',
      id = mappedCommand(name, a)
    const raw = (tool ? [n.text] : n.keys.map((k) => k.text)).map((s) => s.trim()).filter(Boolean)
    const keys = [...new Set(raw.map(shortcutKey))]
    if (!platform && !tool)
      for (const s of raw) {
        if (s.includes('Cmd+') || s.includes('Opt+')) {
          platform = 'mac'
          break
        }
        if (s.includes('Ctrl+')) {
          platform = 'win'
          break
        }
      }
    const problem = !id
      ? 'unmapped'
      : n.complex
        ? 'structure'
        : keys.includes(null) || keys.length > 12
          ? 'chord'
          : null
    const label = (a.name || a.id || a.type || name).slice(0, 150)
    records.push({ ...n, id, tool, label, raw, chords: keys, problem })
    if (problem) unsupported.push({ label, reason: problem, keys: raw.map((k) => k.slice(0, 64)) })
  })
  parser.write(source).close()
  if (!header || !end) fail('缺少根节点')
  const name = (header.filename || 'Photoshop').split('=').at(-1).trim().slice(0, 80)
  return { source, name, platform: platform || 'win', end, records, unsupported, scopes }
}
function attributes(a) {
  return Object.entries(a)
    .map(([key, val]) => ` ${key}="${escape(val)}"`)
    .join('')
}

function buildBlock(row, a, values, nl) {
  const tool = !!a.type,
    tag = tool ? 'tool' : 'command'
  const fields = { ...a, name: a.name || row.title }
  const content = tool
    ? escape(values[0] || '')
    : values.map((k) => nl + '\t\t<shortcut>' + escape(k) + '</shortcut>').join('') + nl + '\t'
  return `<${tag}${attributes(fields)}>${content}</${tag}>`
}

// baseline is the conflict-resolved profile originally imported from this
// template. Only touched bindings are patched. Unknown siblings survive.
export function writeKys(
  rows,
  bindings,
  { template, baseline, platform = template?.platform || 'win', name = 'PhotoSuper' } = {},
) {
  if (!['mac', 'win'].includes(platform)) fail('平台应为 mac 或 win')
  const src =
    template?.source ||
    `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<${root} version="4" filename="${escape(name)}" modified="1" multi-undo="1">\n</${root}>\n`
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const edits = [],
    additions = [],
    omitted = [],
    changed = [],
    byId = new Map()
  for (const n of template?.records || []) {
    if (!n.id) continue
    if (!byId.has(n.id)) byId.set(n.id, [])
    byId.get(n.id).push(n)
  }
  for (const row of rows) {
    const { id } = row,
      fields = kysBindings.get(id),
      keys = bindings[id]
    const same = template && baseline && JSON.stringify(keys) === JSON.stringify(baseline[id])
    const records = byId.get(id) || []
    if (!fields) {
      if (!same && (keys.length || row.defaults.length)) omitted.push({ id, reason: 'unsupported' })
      continue
    }
    if (same && (template.platform === platform || !records.length || fields.type)) continue
    if (!keys.length && !records.length && !row.defaults.length) continue
    const values = keys.map((k) => kysKey(k, platform, !!fields.type))
    if (values.includes(null) || (fields.type && values.length > 1) || records.some((n) => n.problem)) {
      omitted.push({ id, reason: records.some((n) => n.problem) ? 'structure' : 'chord' })
      continue
    }
    if (!records.length) {
      if (!fields.type && !values.length) {
        if (template) omitted.push({ id, reason: 'absent' })
        continue
      }
      additions.push({ tool: !!fields.type, body: buildBlock(row, fields, values, nl) })
    } else
      for (const [i, n] of records.entries()) {
        const replacement = i === 0 ? values : []
        if (n.empty) {
          if (replacement.length) edits.push([n.begin, n.end, buildBlock(row, n.a, replacement, nl)])
        } else if (n.tool) edits.push([n.open, n.close, escape(replacement[0] || '')])
        else {
          for (const [j, k] of n.keys.entries()) {
            if (j >= replacement.length) edits.push([k.begin, k.end, ''])
            else if (k.empty)
              edits.push([k.begin, k.end, '<shortcut>' + escape(replacement[j]) + '</shortcut>'])
            else edits.push([k.open, k.close, escape(replacement[j])])
          }
          const extra = replacement.slice(n.keys.length)
          if (extra.length)
            edits.push([
              n.close,
              n.close,
              extra.map((s) => '\t<shortcut>' + escape(s) + '</shortcut>' + nl + '\t').join(''),
            ])
        }
      }
    changed.push(id)
  }
  const stop = template?.end ?? src.indexOf('</' + root + '>')
  const firstTool = template?.records.find((n) => n.tool)?.begin ?? stop
  for (const tool of [false, true]) {
    const s = additions
      .filter((a) => a.tool === tool)
      .map((a) => '\t' + a.body + nl)
      .join('')
    if (s) {
      const at = tool ? stop : firstTool
      edits.push([at, at, s])
    }
  }
  let out = '',
    cursor = 0
  for (const [start, end, text] of edits.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (start < cursor) fail('写入区间冲突')
    out += src.slice(cursor, start) + text
    cursor = end
  }
  out += src.slice(cursor)
  const bytes = enc.encode(out)
  readKys(bytes)
  return { bytes, omitted, changed, identical: !!template && src === out, platform }
}
