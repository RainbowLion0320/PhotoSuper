import { escape, showDialog, onDialogClose, toast } from './ui.js'
import { check } from '../core/surface.js'
import { flatten, snapshot, applyOperation, renderDocument } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'
import { columns, decodeTable, variableTable } from '../core/variable-table.js'
import { variableInfo, variableDefaults } from '../core/variables.js'
import { variableCanvas, variableVariant, variableBatch, dataMaterials } from '../core/variable-batch.js'
import { photoFile } from './photo-input.js'
import { encode } from './bulk-export.js'
import {
  variableMarkup,
  layerFields,
  dataFields,
  exportFields,
  tableFields,
  downloadFields,
} from './variable-fields.js'

const localFiles = new WeakMap()
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const layersOf = (d) => flatten(d.layers)
const pageSize = 100
const stem = (name) => name.replace(/\.[^.]+$/, '')
const typeFor = (l) => (l.type === 'text' || l.type === 'pixel' ? l.type : 'visibility')
function filtered(sets, value) {
  const key = value.trim().toLocaleLowerCase()
  return sets
    .map((s, i) => ({ i, ...s }))
    .filter(
      (s) =>
        !key || [s.name, ...Object.values(s.values)].some((v) => String(v).toLocaleLowerCase().includes(key)),
    )
}
function unique(list, base, copy = false) {
  if (copy && !list.some((row) => row.name === base)) return base
  let i = 1
  while (list.some((row) => row.name === base + ' ' + i)) i++
  return base + ' ' + i
}
function imageBox(canvas, d, layer, sheet) {
  const g = canvas.getContext('2d')
  const source = sheet || displayCanvas(d, renderDocument(d))
  const area = canvas.parentElement.getBoundingClientRect()
  const ratio = Math.min(2, devicePixelRatio || 1)
  const scale = Math.min(
    3,
    (ratio * (area.width - 24)) / source.width,
    (ratio * (area.height - 24)) / source.height,
  )
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  canvas.style.width = canvas.width / ratio + 'px'
  canvas.style.height = canvas.height / ratio + 'px'
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, canvas.width, canvas.height)
  if (layer?.canvas && !sheet) {
    g.lineWidth = Math.max(1, ratio * 1.3)
    const rect = [
      layer.left * scale,
      layer.top * scale,
      layer.canvas.width * scale,
      layer.canvas.height * scale,
    ]
    g.strokeStyle = '#103830'
    g.strokeRect(...rect)
    g.setLineDash([ratio * 5, ratio * 3])
    g.strokeStyle = '#93ffe0'
    g.strokeRect(...rect)
  }
}
export function variablePanel(start, { tab, apply, download }) {
  const base = tab.doc
  check(base.compatibility.editable && !base.fixedChannels, '需要可编辑的分层文档')
  check(!base.variableWarning, base.variableWarning)
  const history = [{ doc: base }],
    files = localFiles.get(tab) || new Map()
  const lifetime = new AbortController()
  let pos = 0,
    doc = base,
    all,
    info,
    sets,
    cur = 0,
    selected = tab.id,
    kind,
    mode = ['import', 'apply'].includes(start) ? 'sets' : start
  let form,
    root,
    timer,
    table,
    browse,
    material,
    last,
    flag = false,
    serial = 0,
    busy = false,
    closed = false,
    previewSheet,
    exportState = {}
  let pending = false,
    commitImage = start === 'apply',
    currentBatch = 0
  const $ = (s) => form.querySelector(s),
    field = (k) => $('[name="' + k + '"]'),
    control = (k) => $('[data-var="' + k + '"]')
  const col = () => [...columns(info.bindings)]
  const values = () => sets[cur]
  const current = () => all.find((l) => l.id === selected)
  const active = () => !closed && form.isConnected && form.closest('dialog').open
  const error = (e) => {
    if (active()) $('#formerror').textContent = e?.message || e || ''
  }
  const status = (text) => {
    $('.vStatus').textContent = text
    $('.vStatus').title = text
  }
  const stemName = stem(tab.name)
  function prepare(d) {
    return dataMaterials(d, files, async (file) =>
      variableCanvas(d, (await photoFile(file, {}, lifetime.signal)).doc),
    )
  }
  function getMaterials() {
    return (material ??= prepare(doc))
  }
  function sync() {
    doc = history[pos].doc
    all = layersOf(doc)
    info = variableInfo(doc, all, true)
    sets = info.sets
    cur = Math.max(0, Math.min(cur, sets.length - 1))
    if (!current()) selected = all.at(-1).id
    kind ??= info.bindings.find((b) => b.id === selected)?.type ?? typeFor(current())
    material = undefined
    flag = pending = false
    last = previewSheet = null
  }
  function trial(step) {
    const next = snapshot(doc)
    applyOperation(next, step)
    return next
  }
  function record(step, name, after = trial(step)) {
    if (after.variables === doc.variables && after.layersChanged === doc.layersChanged) return false
    history.splice(++pos, history.length, { doc: after, step })
    sync()
    if (name != null)
      cur = Math.max(
        0,
        sets.findIndex((s) => s.name === name),
      )
    error('')
    return true
  }
  function editStep() {
    const name = field('rowName').value.trim()
    const values = Object.fromEntries(
      col().map(([k, type], i) => [
        k,
        type === 'visibility' ? field('value' + i).value === 'true' : field('value' + i).value,
      ]),
    )
    return { op: 'dataSet', action: 'set', name, values }
  }
  function saveEntry() {
    if (mode === 'define' && pending) return define()
    if (mode !== 'sets' || !flag) return
    const step = editStep()
    if (values() && step.name !== values().name) {
      const original = values().name
      const move = { op: 'dataSet', action: 'rename', name: original, newName: step.name }
      const renamed = trial(move),
        done = snapshot(renamed)
      applyOperation(done, step)
      record(move, step.name, renamed)
      record(step, step.name, done)
    } else record(step, step.name)
    flag = pending = false
  }
  function footer() {
    control('undo').disabled = busy || pos === 0
    control('redo').disabled = busy || pos === history.length - 1
    const possible = mode === 'sets' && !!info.columns && (sets.length || flag)
    $('[data-commit-opt]').hidden = !possible
    field('use').checked = possible && commitImage
    $('button.primary').disabled = busy
    $('button.primary').textContent =
      possible && commitImage ? '应用到画布' : pos || flag || pending ? '保存模板更改' : '完成'
  }
  function nav() {
    const m = values()
    $('[data-pick]').innerHTML = sets.length
      ? sets
          .map(
            (r, i) =>
              `<option value="${i}" ${i === cur ? 'selected' : ''}>${i + 1} / ${sets.length}　${escape(r.name)}</option>`,
          )
          .join('')
      : '<option>尚无数据组</option>'
    $('[data-pick]').disabled = !sets.length
    control('prev').disabled = cur === 0
    control('next').disabled = cur >= sets.length - 1
    for (const k of ['copy', 'up', 'down', 'remove'])
      control(k).disabled = !m || (k === 'up' && cur === 0) || (k === 'down' && cur === sets.length - 1)
    control('add').disabled = control('csv').disabled = control('table').disabled = !info.columns
    for (const item of root.querySelectorAll('.vTabs [data-var]'))
      item.setAttribute('aria-pressed', item.dataset.var === mode)
    footer()
  }
  function rows(scroll = false, page) {
    const filteredRows = filtered(sets, $('[data-filter]').value),
      keys = col()
    $('[data-set-count]').textContent =
      `数据组  ${filteredRows.length === sets.length ? sets.length : filteredRows.length + ' / ' + sets.length}`
    const div = $('.vRows')
    const index = filteredRows.findIndex((r) => r.i === cur)
    const total = Math.ceil(filteredRows.length / pageSize)
    const at = Math.max(0, Math.min(total - 1, page ?? Math.floor(index / pageSize)))
    const pages = $('.vPage')
    pages.hidden = total <= 1
    pages.dataset.index = String(at)
    pages.querySelector('span').textContent = at + 1 + ' / ' + total
    control('previousPage').disabled = !at
    control('nextPage').disabled = at >= total - 1
    const shown = filteredRows.slice(at * pageSize, (at + 1) * pageSize)
    if (page != null) div.scrollTop = 0
    const show = (v) => (typeof v === 'boolean' ? (v ? '显示' : '隐藏') : v || '—')
    const missing = new Set(getMaterials().missing(shown))
    const body = shown
      .map(
        (r) =>
          `<tr data-vrow="${r.i}" aria-selected="${cur === r.i}"><th>${String(r.i + 1).padStart(2, '0')}　${escape(r.name)}</th>${keys.map(([k, t], j) => `<td data-cell="${j}" class="${t === 'pixel' && r.values[k] && missing.has(r.values[k]) ? 'vMissing' : ''}">${escape(show(r.values[k]))}</td>`).join('')}</tr>`,
      )
      .join('')
    div.innerHTML = body
      ? `<table><thead><tr><th>名称</th>${keys.map(([k]) => '<th>' + escape(k) + '</th>').join('')}</tr></thead><tbody>${body}</tbody></table>`
      : `<p>${sets.length ? '没有匹配的记录' : info.columns ? '新建一组，或直接拖入一张 CSV / TSV 表。' : '先在「定义」中选择图层，绑定变量后即可填写表格。'}</p>`
    if (scroll)
      div.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function bindNote() {
    const input = field('variable')
    const name = input.value
    const links = info.bindings.filter((b) => b.id !== selected && b.name === name)
    $('[data-link]').textContent = links.length
      ? `同名联动  ·  ${links.map((b) => b.layer || '#' + b.id).join('、')}`
      : kind === 'pixel'
        ? '适合保留全图，填充铺满图框。空白剪贴层使用底图边界。'
        : '同名变量可一次替换多个图层。'
    if (kind !== 'pixel') return
    const method = field('method').value
    field('clip').disabled = !['fill', 'asIs'].includes(method)
    if (field('clip').disabled) field('clip').checked = false
    for (const el of root.querySelectorAll('[data-align]')) el.disabled = method === 'conform'
  }
  function tableStep() {
    return {
      op: 'dataSet',
      action: 'import',
      table: table.text,
      append: field('append').checked,
      firstColumn: field('first').checked,
    }
  }
  function tableNote() {
    const dest = $('[data-import-info]')
    try {
      const op = tableStep(),
        result = trial(op)
      dest.textContent = `导入后共有 ${result.variables.sets.length} 个数据组。${op.append ? '保留当前行。' : sets.length ? '现有数据组会被替换，可撤销。' : ''}`
      control('read').disabled = false
    } catch (e) {
      dest.textContent = e.message
      control('read').disabled = true
    }
  }
  function fit() {
    if (!field('textFit')) return {}
    const textFit = field('textFit').value
    const minScale = textFit === 'shrink' ? Number(field('minScale').value) / 100 : undefined
    const textWidths = {}
    for (const [i, [name, type]] of col().entries()) {
      const width = type === 'text' && field('width' + i)
      if (width && width.value) textWidths[name] = Number(width.value)
    }
    return { textFit, minScale, textWidths }
  }
  function exportNote() {
    if (field('textFit')) $('[data-scale]').hidden = field('textFit').value !== 'shrink'
    const native = ['psd', 'psb'].includes(field('format').value)
    field('keep').disabled = !native
    $('[data-edges]').hidden = native
    $('[data-retention]').textContent = native
      ? field('keep').value === 'all'
        ? '每份文件都包含完整数据表及原有路径。请检查敏感信息。'
        : '保留可编辑图层。请另行核对隐藏图层和文件简介。'
      : '导出合成图及颜色配置文件。'
    const n =
      field('scope').value === 'one'
        ? Math.min(sets.length, 1)
        : field('scope').value === 'filtered'
          ? filtered(sets, $('[data-filter]').value).length
          : sets.length
    control('proof').textContent = `检查 ${n} 组`
    control('zip').disabled = control('proof').disabled = !n
  }
  function panel() {
    const dest = $('.vConfig')
    if (mode === 'define') {
      dest.innerHTML = layerFields(doc, all, info, selected, kind)
      bindNote()
    } else if (mode === 'sets') {
      dest.innerHTML = dataFields(doc, all, info, values(), files)
      if (!values() && field('rowName')) field('rowName').value = unique(sets, '数据组')
    } else if (mode === 'import') {
      dest.innerHTML = tableFields(table.name)
      tableNote()
    } else if (mode === 'csv') dest.innerHTML = downloadFields()
    else {
      dest.innerHTML = exportFields(col())
      for (const [k, v] of Object.entries(exportState)) if (field(k)) field(k).value = v
      exportNote()
    }
  }
  function draw(scroll = false) {
    panel()
    nav()
    rows(scroll)
    queue()
  }
  function queue(delay = 0) {
    last = previewSheet = null
    window.clearTimeout(timer)
    const seq = ++serial
    timer = setTimeout(async () => {
      if (!active() || seq !== serial || busy) return
      const wanted = field('preview').checked
      try {
        let next = doc,
          row = values()
        const notes = []
        if (wanted && mode === 'sets' && flag) {
          const step = editStep()
          step.name = 'preview'
          next = trial(step)
          row = next.variables.sets.find((r) => r.name === step.name)
        }
        const mat = next === doc ? getMaterials() : prepare(next)
        const missing = row && wanted ? mat.missing([row]) : []
        if (row && wanted) {
          if (missing.length) {
            // Show text and visibility while keeping the original picture, with
            // an explicit warning. Never use this approximation for commit/export.
            const safe = { ...row, values: { ...row.values } }
            for (const [key, type] of col())
              if (type === 'pixel' && missing.includes(safe.values[key])) safe.values[key] = ''
            const work = snapshot(next)
            applyOperation(work, { op: 'dataSet', action: 'set', ...safe })
            next = work
            row = safe
          }
          next = await variableVariant(next, row, mat, 'all', mode === 'export' ? fit() : {}, notes)
        }
        if (!active() || seq !== serial || busy) return
        last = next
        drawPicture()
        const msg = missing.length
          ? '保留原图预览 · 缺少 ' + missing.slice(0, 3).join('、')
          : row && wanted
            ? '预览 · ' + (flag ? '草稿' : row.name)
            : '当前母版'
        const layout = notes
          .map(
            (n) =>
              n.name +
              ' ' +
              (n.scale < 1
                ? '缩至 ' + Math.floor(n.scale * 100) + '%'
                : n.issues.includes('overset')
                  ? '框内溢出'
                  : n.issues.includes('length')
                    ? '超过预留长度'
                    : '超出画布'),
          )
          .join('、')
        if ($('[data-fitnote]')) $('[data-fitnote]').textContent = layout
        status(msg + '  ·  ' + (layout || doc.width + ' × ' + doc.height + ' px'))
      } catch (e) {
        if (active() && seq === serial) {
          status('预览未更新 · ' + e.message)
          imageBox($('canvas'), doc)
        }
      }
    }, delay)
  }
  function drawPicture() {
    const d = last || doc
    imageBox(
      $('canvas'),
      d,
      !previewSheet && mode === 'define' ? layersOf(d).find((l) => l.id === selected) : null,
      previewSheet,
    )
  }
  function goTo(index, focus) {
    saveEntry()
    cur = Math.max(0, Math.min(index, sets.length - 1))
    if (mode !== 'export') mode = 'sets'
    draw(true)
    if (focus != null) field('value' + focus)?.focus()
  }
  async function accept(inputs, cell) {
    const list = [...inputs]
    if (!list.length) return
    const sheet = list.filter((f) => /\.(csv|tsv|txt)$/i.test(f.name)),
      images = list.filter((f) => !sheet.includes(f))
    check(sheet.length <= 1, '一次只能导入一份表格')
    if (sheet.length) {
      check(info.columns, '请先定义变量')
      check(sheet[0].size <= 12000000, '表格过大')
      saveEntry()
      const text = decodeTable(await sheet[0].arrayBuffer())
      if (!active()) return
      table = { text, name: sheet[0].name }
      mode = 'import'
    }
    check(new Set(images.map((x) => x.name)).size === images.length, '有同名图片，请先分别命名')
    for (const f of images) files.set(f.name, f)
    localFiles.set(tab, files)
    material = null
    if (cell != null && mode === 'sets' && images.length === 1) {
      field('value' + cell).value = images[0].name
      flag = true
    }
    if (flag && mode === 'sets') {
      rows()
      footer()
      queue()
    } else draw()
  }
  function block(on) {
    busy = on
    for (const el of root.querySelectorAll('button,select,input,textarea')) {
      if (el.matches('[data-var=stop]')) continue
      if (on) {
        if (!el.disabled) {
          el.dataset.paused = ''
          el.disabled = true
        }
      } else if (el.hasAttribute('data-paused')) {
        el.disabled = false
        delete el.dataset.paused
      }
    }
    $('button.primary').disabled = on
    if ($('.vProgress')) $('.vProgress').hidden = !on
  }
  async function batch(proof) {
    const seq = ++currentBatch
    ++serial
    const { scope, format, keep, edge } = Object.fromEntries(
      ['scope', 'format', 'keep', 'edge'].map((k) => [k, field(k).value]),
    )
    const rows =
      scope === 'one' ? [values()] : scope === 'filtered' ? filtered(sets, $('[data-filter]').value) : sets
    check(rows.length > 0 && rows.length <= 256, '请使用筛选选择 1 到 256 组')
    const layout = fit()
    const maxSize = field('edge').closest('label').hidden || !edge ? undefined : Number(edge)
    if (maxSize !== undefined)
      check(Number.isInteger(maxSize) && maxSize >= 1 && maxSize <= 16384, '最长边需要 1 到 16384 像素')
    block(true)
    previewSheet = null
    try {
      const verify = () => check(active() && seq === currentBatch, '批处理已停止')
      const batch = await variableBatch(
        doc,
        { sets: rows.map((r) => r.name), format, keep, maxSize, dryRun: proof, ...layout },
        {
          material: getMaterials(),
          encode,
          progress: async (i, n) => {
            verify()
            status('保存并核对  ·  ' + i + ' / ' + n)
            $('progress').max = n
            $('progress').value = i
            await tick()
            verify()
          },
        },
      )
      verify()
      previewSheet = batch.sheet
      drawPicture()
      const affected = batch.manifest.files.filter((f) => f.textLayout?.length)
      const note = affected.length
        ? ` · ${affected.length} 组${layout.textFit === 'shrink' ? '已缩小文字' : '存在长文字'}`
        : ''
      if ($('[data-fitnote]'))
        $('[data-fitnote]').textContent = affected.length
          ? '检查 ' +
            affected
              .slice(0, 3)
              .map((f) => f.name)
              .join('、') +
            (affected.length > 3 ? ' 等' : '')
          : ''
      status(`${batch.manifest.files.length} 个文件已通过保存回读 · ${format.toUpperCase()}${note}`)
      if (!proof) await download(stemName + '-数据组.zip', batch.archive, 'application/zip')
    } finally {
      if (active()) block(false)
    }
  }
  function define() {
    const op = {
      op: 'variable',
      action: 'define',
      type: kind,
      id: selected,
      name: field('variable').value.trim(),
    }
    if (kind === 'pixel') {
      const { align, valign } = $('[data-align][aria-pressed=true]').dataset
      Object.assign(op, {
        align,
        valign,
        method: field('method').value,
        clip: field('clip').checked,
        resetFrame: !!field('resetFrame')?.checked,
      })
    }
    record(op)
    pending = false
  }
  function chooseLayer(id, type) {
    if (pending) define()
    const layer = all.find((l) => l.id === id)
    check(layer, '图层已失去关联，先选取新的目标')
    selected = id
    kind = type ?? info.bindings.find((b) => b.id === id)?.type ?? typeFor(layer)
    mode = 'define'
    draw()
  }
  async function run(button) {
    const cmd = button.dataset.var
    if (cmd === 'stop') {
      currentBatch++
      return
    }
    if (busy) return
    error('')
    if (pending && ['add', 'copy', 'remove', 'up', 'down', 'images'].includes(cmd)) define()
    if (cmd === 'undo' || cmd === 'redo') {
      pos = Math.max(0, Math.min(history.length - 1, pos + (cmd === 'undo' ? -1 : 1)))
      sync()
      if (mode === 'import' || mode === 'csv') mode = 'sets'
      draw()
      return
    }
    if (cmd === 'nextPage' || cmd === 'previousPage')
      return rows(false, Number($('.vPage').dataset.index) + (cmd === 'previousPage' ? -1 : 1))
    if (cmd === 'prev' || cmd === 'next') return goTo(cur + (cmd === 'prev' ? -1 : 1))
    if (cmd === 'base') {
      field('preview').checked = !field('preview').checked
      change(field('preview'))
      return
    }
    if (cmd === 'images' || cmd === 'browse') {
      browse = cmd === 'browse' ? Number(button.dataset.col) : undefined
      const input = $('[data-pictures]')
      input.multiple = browse == null
      input.click()
      return
    }
    if (cmd === 'table') {
      $('[data-tablefile]').click()
      return
    }
    if (cmd === 'pin') {
      for (const target of root.querySelectorAll('[data-align]'))
        target.setAttribute('aria-pressed', button === target)
      pending = true
      footer()
      return
    }
    if (['sets', 'define', 'export', 'csv'].includes(cmd)) {
      saveEntry()
      mode = cmd
      return draw()
    }
    if (cmd === 'bind') {
      define()
    } else if (cmd === 'unbind') {
      record({ op: 'variable', action: 'unbind', type: kind, id: selected })
    } else if (cmd === 'rename') {
      const old = info.bindings.find((b) => b.type === kind && b.id === selected)
      record({ op: 'variable', action: 'rename', name: old.name, newName: field('variable').value.trim() })
    } else if (cmd === 'add' || cmd === 'copy') {
      saveEntry()
      mode = 'sets'
      const row = values()
      if (row && cmd === 'copy') {
        const name = unique(sets, row.name + ' 副本', true)
        record({ op: 'dataSet', action: 'set', name, from: row.name }, name)
      } else {
        const name = unique(sets, '数据组')
        record({ op: 'dataSet', action: 'set', name, values: variableDefaults(doc, all) }, name)
      }
      $('[data-filter]').value = ''
      draw(true)
      field('rowName').select()
      return
    } else if (cmd === 'remove') {
      record({ op: 'dataSet', action: 'remove', name: values().name })
    } else if (cmd === 'up' || cmd === 'down') {
      saveEntry()
      const name = values().name
      record({ op: 'dataSet', action: 'move', name, index: cur + (cmd === 'up' ? -1 : 1) }, name)
    } else if (cmd === 'update') {
      if (!values() && !flag) flag = true
      saveEntry()
    } else if (cmd === 'discard') {
      flag = pending = false
      error('')
    } else if (cmd === 'read') {
      record(tableStep())
      cur = 0
      mode = 'sets'
      $('[data-filter]').value = ''
    } else if (cmd === 'write') {
      const f = field('sheetFile').value
      const data = sets.length
        ? doc.variables
        : { bindings: info.bindings, sets: [{ name: '数据组 1', values: variableDefaults(doc, all) }] }
      const text = variableTable(data, { delimiter: f === 'csv' ? ',' : '\t', names: field('names').checked })
      await download(
        stemName + '.' + f,
        new TextEncoder().encode(text),
        f === 'csv' ? 'text/csv' : 'text/tab-separated-values',
      )
      return
    } else if (cmd === 'zip' || cmd === 'proof') return batch(cmd === 'proof')
    draw(true)
  }
  function change(target) {
    if (target.matches('[data-pick]')) return goTo(Number(target.value))
    if (target.name === 'preview') {
      control('base').textContent = target.checked ? '看母版' : '看效果'
      return queue()
    }
    if (target.name === 'layer') return chooseLayer(Number(target.value))
    if (target.name === 'type') return chooseLayer(selected, target.value)
    if (target.name === 'use') {
      commitImage = target.checked
      footer()
      return
    }
    if (mode === 'define' && target.name === 'method') return bindNote()
    if (mode === 'import') return tableNote()
    if (mode === 'export' && target.name) {
      exportState[target.name] = target.value
      if (['textFit', 'minScale'].includes(target.name) || target.name.startsWith('width')) queue()
      else {
        previewSheet = null
        drawPicture()
      }
      return exportNote()
    }
  }
  function handle(work) {
    return async (e) => {
      try {
        await work(e)
      } catch (err) {
        error(err)
      }
    }
  }
  function startForm(container) {
    form = container
    root = $('.variablePanel')
    $('.actions').insertAdjacentHTML(
      'afterbegin',
      '<label data-commit-opt><input type="checkbox" name="use"> 同时应用当前数据组</label>',
    )
    sync()
    if (!info.columns && mode !== 'define') mode = 'define'
    root.onclick = handle(async (e) => {
      const btn = e.target.closest('[data-var]')
      if (btn) return run(btn)
      const ref = e.target.closest('[data-binding]')
      if (ref) {
        const b = info.bindings[Number(ref.dataset.binding)]
        if (b.problem) {
          record({ op: 'variable', action: 'relink', sourceId: b.id, type: b.type, id: selected })
          return chooseLayer(selected, b.type)
        }
        return chooseLayer(b.id, b.type)
      }
      const row = e.target.closest('[data-vrow]')
      if (row) return goTo(Number(row.dataset.vrow), e.target.dataset.cell)
      if (e.target.matches('canvas') && mode === 'define') {
        const rect = e.target.getBoundingClientRect()
        const x = ((e.clientX - rect.x) * doc.width) / rect.width,
          y = ((e.clientY - rect.y) * doc.height) / rect.height
        const matches = layersOf(last || doc)
          .reverse()
          .filter(
            (l) =>
              !l.hidden &&
              l.canvas &&
              l.left <= x &&
              l.top <= y &&
              l.left + l.canvas.width > x &&
              l.top + l.canvas.height > y,
          )
        if (matches.length) chooseLayer(matches[0].id)
      }
    })
    const sheet = $('[data-tablefile]'),
      images = $('[data-pictures]')
    sheet.onchange = images.onchange = handle(async (e) => {
      const items = [...e.target.files]
      e.target.value = ''
      await accept(items, e.target === images ? browse : null)
    })
    root.ondragover = (e) => e.preventDefault()
    root.ondrop = handle((e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!busy) return accept(e.dataTransfer.files)
    })
    form.onchange = handle((e) => {
      if (e.target.type !== 'file') return change(e.target)
    })
    root.oninput = handle((e) => {
      const t = e.target
      if (t.matches('[data-filter]')) {
        rows()
        if (mode === 'export') exportNote()
      } else if (mode === 'export' && t.matches('.vConfig input')) {
        exportState[t.name] = t.value
        queue(180)
      } else if (
        mode === 'define' &&
        t.matches('.vConfig input,.vConfig select') &&
        !['layer', 'type'].includes(t.name)
      ) {
        pending = true
        bindNote()
        footer()
      } else if (mode === 'sets' && t.matches('.vConfig input,.vConfig textarea,.vConfig select')) {
        flag = true
        footer()
        queue(150)
      }
    })
    form.onkeydown = handle((e) => {
      if (busy) return
      if (!['TEXTAREA', 'INPUT', 'SELECT'].includes(e.target.tagName)) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          return run(control(e.shiftKey ? 'redo' : 'undo'))
        }
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          return goTo(cur + (e.key === 'ArrowRight' ? 1 : -1))
        }
      } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault()
        if (e.target.name === 'variable') return run(control('bind'))
        if (e.target.name === 'rowName') return run(control('update'))
      }
    })
    const resized = new ResizeObserver(() => {
      if (active() && !busy && (last || previewSheet)) drawPicture()
    })
    resized.observe($('.vView'))
    onDialogClose(form, () => {
      closed = true
      currentBatch++
      serial++
      clearTimeout(timer)
      lifetime.abort()
      resized.disconnect()
    })
    error('')
    draw()
    if (start === 'import' && info.columns) sheet.click()
  }
  async function finish() {
    if (busy) return false
    check(tab.doc === base, '母版已改变，请重新打开变量面板')
    saveEntry()
    const steps = history.slice(1, pos + 1).map((e) => e.step)
    let result = doc
    if (mode === 'sets' && commitImage && values()) {
      block(true)
      try {
        result = await variableVariant(doc, values(), getMaterials(), 'all')
        steps.push({ op: 'dataSet', action: 'apply', name: values().name })
      } finally {
        if (active()) block(false)
      }
    }
    if (!active()) return false
    const title =
      commitImage && mode === 'sets' && values() ? '应用数据组 · ' + values().name : '编辑变量和数据组'
    if (steps.length) {
      apply(steps, title, undefined, {
        source: base,
        steps,
        doc: result,
        results: Array(steps.length).fill(undefined),
      })
      toast(title)
    }
  }
  showDialog('变量与数据组', variableMarkup(), '保存模板更改', finish, startForm)
}
