import { $, escape, options, showDialog, onDialogClose, toast, warn, setMenuPreferences } from './ui.js'
import { shortcutModel, shortcutStore, colorNames } from '../core/shortcuts.js'
import { keyLabel, eventKey } from '../core/shortcut-key.js'
import { shortcutRows, commandId } from './shortcut-catalog.js'
import { icon } from './icons.js'

const model = shortcutModel(shortcutRows)
const defaults = model.resolved(model.preset())
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const title = (id) => model.lookup(id).title
const label = (k) => keyLabel(k, isMac)
const keyButton = (id, text, extra = '') =>
  `<button type="button" data-key-op="${id}" ${extra}>${text}</button>`
const reserved = new Set(['Mod+Q', 'Mod+H', 'Mod+Alt+H', 'Mod+Shift+W'])
function cycle(index, chord, active, direct) {
  const list = index.get(chord)
  if (list)
    return list[
      direct && !defaultsForCommand(list) ? (list.findIndex((x) => x.id === active) + 1) % list.length : 0
    ]
  if (!chord?.startsWith('Shift+')) return
  const tools = index.get(chord.slice(6))
  if (!tools?.length || defaultsForCommand(tools)) return
  const idx = tools.findIndex((x) => x.id === active)
  return tools[(Math.max(0, idx) + 1) % tools.length]
}
function defaultsForCommand(list) {
  return !list.every((x) => x.tool)
}
function renderInfo(report) {
  if (!report) return ''
  return `<details><summary>已对应 ${report.mapped} 项　保留未映射 ${report.unsupported.length} 项　冲突 ${report.warnings.length} 组</summary>
  ${report.warnings.map((w) => `<p>${escape(label(w.key))}　${escape(w.removed.map(title).join('、'))} 已取消绑定${w.keep.length ? '，保留 ' + escape(w.keep.map(title).join('、')) : ''}</p>`).join('')}
  <p>${escape([...report.scopes, ...report.unsupported.map((x) => x.label)].join(' · '))}</p></details>`
}
export function keyboardPreferences({ mac, download, active, run, refresh }) {
  let current = model.preset(),
    state = defaults,
    capture = null
  const shortcuts = (id) => state.bindings[commandId(id)]
  const shortcut = (id, fallback = '') => {
    const keys = shortcuts(id)
    if (!keys) return fallback
    const k = keys[0]
    if (!k) return ''
    const group = state.index.get(k)
    if (current.cycle === 'shift' && group.length > 1 && group[0].id !== commandId(id))
      return label('Shift+' + k)
    return label(k)
  }
  function display() {
    state = model.resolved(current)
    setMenuPreferences({ shortcut, hidden: new Set(current.hidden), colors: current.colors, f10: state.index.has('F10') })
    const k = shortcut('palette')
    $('#quick kbd').textContent = k
    $('#quick').title = '查找命令与图层 ' + k
    $('#quick').setAttribute('aria-label', $('#quick').title)
    for (const button of document.querySelectorAll('#tools [data-action^="tool-"]')) {
      const id = commandId(button.dataset.action)
      if (!state.bindings[id]) continue
      button.title = title(id) + '  ' + shortcut(id) + (button.dataset.ready ? ' · 长按或右键切换' : '')
      button.setAttribute('aria-label', button.title)
    }
    mac
      ?.menuKeys?.(
        Object.fromEntries(
          shortcutRows
            .filter((r) => !r.tool)
            .map(({ id }) => [
              id,
              {
                key: shortcuts(id).find((k) => k.includes('Mod+')) || '',
                hidden: current.hidden.includes(id),
              },
            ]),
        ),
      )
      .catch(warn)
  }
  function boot() {
    try {
      const saved = localStorage.getItem(shortcutStore)
      if (saved) current = model.preset(JSON.parse(saved))
    } catch {
      warn('没有载入旧快捷键设置，已使用默认键位')
    }
    display()
  }
  // Keep the editor's original contextual handlers for unmodified chords,
  // including trusted paste, selection gestures, and per-tool brush controls.
  function keyboard(e) {
    const k = eventKey(e)
    if (!k) return false
    const old = cycle(defaults.index, k, active(), false)
    const row = cycle(state.index, k, active(), current.cycle === 'direct')
    const altered = (key) => {
      const a = defaults.index.get(key) || [],
        b = state.index.get(key) || []
      return a.length !== b.length || a.some((r, i) => b[i] !== r)
    }
    const changed =
      altered(k) ||
      (k.startsWith('Shift+') && altered(k.slice(6))) ||
      (row?.tool && current.cycle === 'direct')
    if (!changed && !['shortcuts', 'editMenus', 'saveCopy'].includes(row?.id)) return false
    if (row && (!e.repeat || row.id.startsWith('brush:') || row.id.startsWith('zoom'))) run(row.id)
    return !!row || !!old
  }
  function open(menu = false) {
    let p = model.preset(current, { trusted: true }),
      selected = menu ? 'new' : 'tone:curves',
      mode = menu ? 'menu' : 'keys',
      report = p.source ? model.read(new TextEncoder().encode(p.source)).report : null,
      chord = '',
      pending = false
    const choices = Object.fromEntries(
      [...new Set(shortcutRows.flatMap((r) => r.categories))].map((x) => [x, x]),
    )
    const markup = `<section class="keyEditor">
      <div class="keyHead"><input aria-label="方案名称" id="keyName" maxlength="80">
      ${keyButton('import', '导入…')}<input type="file" id="keyFile" hidden accept=".kys,.json">
      <select id="keyFormat" aria-label="导出格式">${options({ json: 'PhotoSuper JSON', kys: 'Photoshop KYS', html: '速查表 HTML' }, 'json')}</select>
      ${keyButton('export', '导出…')}${keyButton('reset', '恢复默认')}</div>
      <div class="keyHead">${keyButton('keys', '快捷键')}${keyButton('menu', '菜单')}
      <input type="search" autofocus id="keyQuery" aria-label="查找命令或组合键" placeholder="查找命令、工具或组合键">
      <select id="keyGroup" aria-label="分类">${options({ '': '全部分类', ...choices }, '')}</select></div>
      <div class="keyColumns"><div id="keyList" aria-label="命令列表"></div><div id="keySide"></div></div>
      <div id="keyNote" aria-live="polite"></div><div id="keyReport"></div></section>`
    showDialog(
      '键盘快捷键和菜单',
      markup,
      '应用',
      () => {
        if (pending || capture || chord) throw Error('请先完成分配或取消本次录入')
        const next = model.preset({ ...p, name: $('#keyName').value })
        localStorage.setItem(shortcutStore, JSON.stringify(next))
        current = next
        refresh()
        display()
        toast('已应用快捷键和菜单 · ' + current.name)
      },
      (form) => {
        const list = $('#keyList'),
          side = $('#keySide'),
          query = $('#keyQuery'),
          group = $('#keyGroup'),
          note = $('#keyNote'),
          name = $('#keyName')
        const msg = (s) => (note.textContent = s)
        const record = () => p.bindings[selected] ?? model.lookup(selected).defaults
        const end = () => {
          capture = null
          chord = ''
        }
        const change = (patch) => {
          p = model.apply(p, patch).profile
          end()
          draw()
        }
        const setKeys = (keys, replace = false) => change({ bindings: { [selected]: keys }, replace })
        const select = (id) => {
          selected = id
          end()
          draw()
        }
        function details() {
          if (!selected) {
            side.textContent = '没有匹配的命令'
            return
          }
          const row = model.lookup(selected)
          side.innerHTML = `<small>${escape(row.category)}</small><h3>${escape(row.title)}</h3>`
          if (mode === 'menu') {
            side.innerHTML += `<label><input type="checkbox" id="keyVisible" ${p.hidden.includes(selected) ? '' : 'checked'} ${['palette', 'shortcuts', 'editMenus'].includes(selected) ? 'disabled' : ''}> 在菜单中显示</label>
            <label>颜色标记 <select id="keyColor">${options(colorNames, p.colors[selected] || 'none')}</select></label>
            <small>已隐藏的项目仍可从快速查找或“显示所有菜单项”进入。颜色标记显示在编辑器菜单中。</small>`
            $('#keyColor').onchange = (e) => change({ colors: { [selected]: e.target.value } })
            $('#keyVisible').onchange = (e) =>
              change({
                hidden: e.target.checked ? p.hidden.filter((x) => x !== selected) : [...p.hidden, selected],
              })
            return
          }
          const keys = record(),
            group = model.resolved(p).index.get(chord || keys[0]) || [],
            others = group.filter((r) => r.id !== selected),
            shared = row.tool && others.every((r) => r.tool),
            conflict = others.length && !shared
          side.innerHTML += `<div class="keyChips">${keys.map((k, i) => keyButton('remove.' + i, escape(label(k)) + ' ×', 'aria-label="移除 ' + escape(label(k)) + '"')).join('') || '未分配'}</div>
        ${keyButton('record', capture ? '请按组合键…' : chord ? escape(label(chord)) : '录入快捷键', 'id="keyRecord"')}
        <small class="keyConflict">${others.length ? (shared ? '共用轮换　' : '将取消其他绑定　') + escape(others.map((r) => r.title).join('、')) : capture ? '按 Esc 取消录入' : row.kys ? '支持 Photoshop 键位映射' : 'PhotoSuper 独立命令'}</small>
        <div class="keyHead">${chord ? keyButton('assign', conflict ? '替换冲突' : '分配') : keyButton('default', '恢复此项')}${capture || chord ? keyButton('abort', '取消录入') : keyButton('clear', '清除')}</div>
        <label><input type="checkbox" id="keyShift" ${p.cycle === 'shift' ? 'checked' : ''}> 用 Shift 切换共用键的工具</label>`
          $('#keyShift').onchange = (e) => change({ cycle: e.target.checked ? 'shift' : 'direct' })
          if (capture) $('#keyRecord').focus()
        }
        function draw(jump = false) {
          const all = model
            .search(p, query.value)
            .filter(
              (r) => (mode === 'keys' || !r.tool) && (!group.value || r.categories.includes(group.value)),
            )
          if (!all.some((r) => r.id === selected)) selected = all[0]?.id
          for (const k of ['keys', 'menu'])
            form.querySelector('[data-key-op="' + k + '"]').setAttribute('aria-pressed', k === mode)
          const offset = list.scrollTop
          list.innerHTML = all
            .map(
              (r) =>
                `<button type="button" data-key-id="${escape(r.id)}" aria-pressed="${selected === r.id}" class="keyMark-${p.colors[r.id] || 'none'}"><small>${escape(r.category)}</small><span>${escape(r.title)}</span><kbd>${mode === 'keys' ? escape((p.bindings[r.id] ?? r.defaults).map(label).join(' / ')) : p.hidden.includes(r.id) ? '隐藏' : escape(colorNames[p.colors[r.id]] || '显示')}</kbd></button>`,
            )
            .join('')
          if (jump) list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
          else list.scrollTop = offset
          details()
        }
        function load(next) {
          end()
          p = next.profile
          report = next.report
          name.value = p.name
          query.value = group.value = ''
          $('#keyReport').innerHTML = renderInfo(report)
          msg('应用后只更改此设备的设置。移到其他设备时可导出 JSON。')
          draw(true)
        }
        async function act(op) {
          if (pending) return
          msg('')
          if (op === 'record') {
            chord = ''
            capture = (k) => {
              if (!k || (isMac && reserved.has(k))) {
                msg('该按键由系统或输入法保留，请换一组')
                return
              }
              capture = null
              chord = k
              details()
            }
            details()
            return
          }
          if (op === 'abort') {
            end()
            details()
            return
          }
          if (op === 'import') return $('#keyFile').click()
          if (op === 'export') {
            const format = $('#keyFormat').value
            const data = model.write(
              { ...p, name: name.value },
              format,
              report?.platform || (isMac ? 'mac' : 'win'),
            )
            const title = name.value.replace(/[/\\:*?"<>|]/g, '_')
            pending = true
            try {
              const ok = await download(
                title + '.' + format,
                data.bytes,
                { json: 'application/json', kys: 'application/octet-stream', html: 'text/html' }[format],
              )
              if (ok)
                msg(
                  format !== 'kys'
                    ? '已导出方案'
                    : data.identical
                      ? 'KYS 与导入文件逐字节一致'
                      : `KYS 更新 ${data.changed.length} 项，${data.omitted.length} 项无法写入。完整设置请导出 JSON。`,
                )
            } finally {
              pending = false
            }
            return
          }
          if (op === 'reset') return load({ profile: model.preset() })
          if (op === 'keys' || op === 'menu') {
            mode = op
            end()
            group.value = ''
            draw(true)
            return
          }
          if (op === 'assign' && chord) return setKeys([...new Set([...record(), chord])], true)
          if (op === 'clear') return setKeys([])
          if (op === 'default') return setKeys(model.lookup(selected).defaults)
          if (op.startsWith('remove.')) return setKeys(record().filter((_, i) => i !== +op.slice(7)))
        }
        form.addEventListener('click', (e) => {
          const button = e.target.closest('button')
          if (button?.dataset.keyId) select(button.dataset.keyId)
          if (button?.dataset.keyOp) act(button.dataset.keyOp).catch((err) => msg(err.message))
        })
        form.addEventListener(
          'keydown',
          (e) => {
            if (!capture || e.isComposing) return
            e.stopPropagation()
            e.preventDefault()
            if (e.key === 'Escape') {
              end()
              details()
              return
            }
            if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) capture(eventKey(e))
          },
          true,
        )
        query.oninput = group.onchange = () => {
          end()
          draw(true)
        }
        $('#keyFile').onchange = async (e) => {
          const file = e.target.files[0]
          e.target.value = ''
          if (!file) return
          pending = true
          try {
            if (file.size > 3 * 1024 * 1024) throw Error('文件超过 3 MiB')
            const next = model.read(new Uint8Array(await file.arrayBuffer()))
            if (form.isConnected && form.closest('dialog').open) load(next)
          } catch (err) {
            msg(err.message)
          } finally {
            pending = false
          }
        }
        onDialogClose(form, () => {
          if (!document.querySelector('#keyList')) end()
        })
        load({ profile: p, report })
      },
    )
  }
  return {
    keyboard,
    boot,
    open,
    native(k) {
      if (!capture || !k || !$('#keyList')) return false
      capture(k)
      return true
    },
  }
}
