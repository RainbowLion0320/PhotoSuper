import { shortcutKey, keyLabel } from './shortcut-key.js'
import { readKys, writeKys } from './kys.js'

export const colorNames = {
  none: '无',
  red: '红色',
  orange: '橙色',
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  violet: '紫色',
  gray: '灰色',
}
export const shortcutFormat = 'PhotoSuper.Shortcuts'
export const shortcutStore = shortcutFormat + '.1'
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
const check = (ok, message) => {
  if (!ok) throw Error('快捷键 · ' + message)
}
const dict = (x) => x && typeof x === 'object' && !Array.isArray(x)
function fields(x, names) {
  check(dict(x) && Object.keys(x).every((k) => names.includes(k)), '设置包含未知字段')
}
function label(s) {
  check(
    typeof s === 'string' && s.trim() && s.length <= 80 && !/[\x00-\x1f\x7f]/.test(s),
    '方案名需要 1–80 个字符',
  )
  return s.trim()
}
const esc = (t) =>
  String(t).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function shortcutModel(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  function lookup(id) {
    const row = byId.get(id)
    check(!!row, '未知命令 ' + String(id).slice(0, 60))
    return row
  }
  function chords(id, input) {
    const row = lookup(id)
    check(Array.isArray(input) && input.length <= 12, '每项命令最多分配 12 组按键')
    const keys = input.map(shortcutKey)
    check(keys.every(Boolean), row.title + ' 包含不支持的组合键')
    return [...new Set(keys)]
  }
  function indexed(bindings) {
    const index = new Map()
    for (const r of rows)
      for (const key of bindings[r.id]) {
        if (!index.has(key)) index.set(key, [])
        index.get(key).push(r)
      }
    return index
  }
  const shared = (group) => group.length > 1 && group.every((x) => x.tool)
  function resolved(p) {
    const bindings = Object.fromEntries(rows.map((r) => [r.id, p.bindings[r.id] ?? r.defaults]))
    const index = indexed(bindings),
      conflicts = [],
      groups = []
    for (const [key, list] of index) {
      if (list.length < 2) continue
      const record = { key, ids: list.map((r) => r.id) }
      if (shared(list)) groups.push(record)
      else conflicts.push(record)
    }
    return { bindings, index, conflicts, groups }
  }
  function preset(value = {}, opts = {}) {
    fields(value, ['name', 'bindings', 'hidden', 'colors', 'cycle', 'source'])
    const { name = '默认', bindings = {}, hidden = [], colors = {}, cycle = 'shift', source } = value
    const p = { name: label(name), bindings: {}, hidden: [], colors: {}, cycle }
    check(['shift', 'direct'].includes(cycle), '工具切换方式无效')
    check(
      dict(bindings) && dict(colors) && Array.isArray(hidden) && hidden.length <= rows.length,
      '设置格式无效',
    )
    for (const [id, v] of Object.entries(bindings)) {
      const keys = chords(id, v)
      if (!same(keys, lookup(id).defaults)) p.bindings[id] = keys
    }
    for (const id of new Set(hidden)) {
      const row = lookup(id)
      check(!row.tool && !['editMenus', 'shortcuts', 'palette'].includes(id), '这个入口需要保持可见')
      p.hidden.push(id)
    }
    for (const [id, v] of Object.entries(colors)) {
      check(!lookup(id).tool && typeof v === 'string' && Object.hasOwn(colorNames, v), '菜单颜色无效')
      if (v !== 'none') p.colors[id] = v
    }
    if (source !== undefined) {
      check(typeof source === 'string', 'KYS 数据无效')
      if (!opts.trusted) readKys(source)
      p.source = source
    }
    const conflict = resolved(p).conflicts[0]
    if (conflict)
      throw Error(`快捷键冲突 · ${conflict.key} · ${conflict.ids.map((id) => lookup(id).title).join('、')}`)
    return p
  }
  function apply(initial, options = {}) {
    fields(options, ['name', 'bindings', 'hidden', 'colors', 'cycle', 'replace'])
    const { replace = false, ...values } = options
    check(typeof replace === 'boolean', 'replace 应为布尔值')
    const profile = preset(initial, { trusted: true })
    const bindings = { ...profile.bindings },
      wanted = new Set(),
      displaced = []
    if (values.bindings !== undefined) {
      check(dict(values.bindings), '按键设置无效')
      for (const [id, v] of Object.entries(values.bindings)) {
        bindings[id] = chords(id, v)
        wanted.add(id)
      }
    }
    const state = resolved({ bindings })
    if (replace)
      for (const { key, ids } of state.conflicts) {
        const priority = ids.filter((k) => wanted.has(k))
        if (priority.length !== 1 && !priority.every((id) => lookup(id).tool)) continue
        for (const id of ids.filter((k) => !wanted.has(k))) {
          bindings[id] = (bindings[id] ?? lookup(id).defaults).filter((k) => k !== key)
          displaced.push({ id, key })
        }
      }
    if (values.colors !== undefined) check(dict(values.colors), '菜单颜色设置无效')
    return {
      profile: preset(
        { ...profile, ...values, bindings, colors: { ...profile.colors, ...values.colors } },
        { trusted: true },
      ),
      displaced,
    }
  }
  function imported(template) {
    const bindings = {},
      warnings = [],
      unsupported = template.unsupported.slice()
    for (const n of template.records) {
      if (n.problem) continue
      if (!byId.has(n.id)) {
        unsupported.push({ label: n.label, reason: 'unavailable', keys: n.raw })
        continue
      }
      const old = bindings[n.id] || []
      const keys = [...new Set([...old, ...n.chords])]
      if (keys.length > 12) {
        unsupported.push({ label: n.label, reason: 'limit', keys: n.raw })
        continue
      }
      bindings[n.id] = keys
    }
    const requested = new Set(Object.keys(bindings))
    const { conflicts } = resolved({ bindings })
    for (const { key, ids } of conflicts) {
      const incoming = ids.filter((id) => requested.has(id))
      // In an ambiguous import, leave the key unassigned. No first/last wins.
      const keep = incoming.length === 1 || incoming.every((id) => lookup(id).tool) ? incoming : []
      const removed = ids.filter((k) => !keep.includes(k))
      for (const id of removed) bindings[id] = (bindings[id] ?? lookup(id).defaults).filter((k) => k !== key)
      warnings.push({ key, removed, keep })
    }
    const profile = preset(
      {
        name: template.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim() || 'Photoshop',
        bindings,
        source: template.source,
      },
      { trusted: true },
    )
    return {
      profile,
      report: {
        platform: template.platform,
        total: template.records.length,
        mapped: requested.size,
        unsupported,
        warnings,
        scopes: template.scopes,
      },
    }
  }
  function read(data) {
    check(data?.byteLength <= 3 * 1024 * 1024, '文件超过 3 MiB')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data).trimStart()
    if (text.startsWith('<')) return imported(readKys(data))
    const json = JSON.parse(text)
    check(json?.format === shortcutFormat && json?.version === 1, '不是 PhotoSuper 快捷键方案')
    fields(json, ['format', 'version', 'profile'])
    check(json.profile && json.profile.source === undefined, 'JSON 不可嵌入原始 KYS')
    return { profile: preset(json.profile) }
  }
  function write(profile, format = 'json', platform) {
    const p = preset(profile, { trusted: true })
    const { source, ...portable } = p
    let output
    if (format === 'json')
      output = JSON.stringify({ format: shortcutFormat, version: 1, profile: portable }, null, 2) + '\n'
    else if (format === 'html') {
      const visible = rows
        .map(({ category, title, id }) => {
          const keys = (p.bindings[id] ?? lookup(id).defaults)
            .map((k) => keyLabel(k, platform !== 'win'))
            .join(' / ')
          return `<tr><td>${esc(category)}</td><td>${esc(title)}</td><td>${esc(keys)}</td><td>${p.hidden.includes(id) ? '隐藏 ' : ''}${esc(colorNames[p.colors[id]] || '')}</td></tr>`
        })
        .join('')
      output = `<!doctype html><html lang="zh"><meta charset="UTF-8"><title>${esc(p.name)}</title><style>body{font:14px system-ui;max-width:960px;margin:4% auto}td,th{padding:.5em;text-align:left;border-bottom:1px solid #ccc}table{border-collapse:collapse;width:100%}tr{break-inside:avoid}</style><h1>${esc(p.name)}</h1><p>工具共用时${p.cycle === 'shift' ? '按 Shift 切换' : '直接按键切换'}</p><table><thead><tr><th>类别</th><th>命令</th><th>快捷键</th><th>菜单</th></tr></thead><tbody>${visible}</tbody></table></html>`
    } else if (format === 'kys') {
      const template = source ? readKys(source) : null
      const baseline = template ? resolved(imported(template).profile).bindings : null
      return writeKys(rows, resolved(p).bindings, { name: p.name, template, baseline, platform })
    } else check(false, '未知文件格式')
    return { bytes: new TextEncoder().encode(output) }
  }
  function search(p, query = '') {
    const term = query.trim().normalize('NFKC').toLowerCase()
    return rows.filter(
      (r) =>
        !term ||
        [
          r.id,
          r.title,
          ...r.categories,
          ...(p.bindings[r.id] ?? r.defaults).flatMap((k) => [k, keyLabel(k), keyLabel(k, false)]),
        ].some((text) => text.normalize('NFKC').toLowerCase().includes(term)),
    )
  }
  return { rows, lookup, preset, resolved, apply, read, write, search, imported }
}
