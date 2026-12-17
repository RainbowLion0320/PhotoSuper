import { applyOperation, flatten, snapshot } from '../core/document.js'
import { fontMapping, typeChanges, fontRanges, readFontPreset } from '../core/type-search.js'
import { fontFamilies } from '../core/text-style.js'
import { suggestFace } from '../core/font-faces.js'
import { check } from '../core/surface.js'
import {
  installedFaces,
  matchLocalFonts,
  canReadFaces,
  layerCoverage,
  glyphSuggestion,
} from './local-fonts.js'
import { floating } from './adjust.js'
import { escape } from './ui.js'
import { icon } from './icons.js'

const states = { exact: '本机已匹配', family: '仅匹配家族', missing: '未匹配', unchecked: '未确认' }

function usage(layers) {
  const all = new Map()
  for (const layer of layers) {
    for (const { font } of fontRanges(layer.text)) {
      if (!font) continue
      if (!all.has(font))
        all.set(font, {
          name: font,
          layers: new Set(),
          text: layer.text.text,
          count: 0,
          target: '',
          state: 'unchecked',
        })
      const item = all.get(font)
      item.layers.add(layer.id)
      item.count++
    }
  }
  return [...all.values()]
}

function previewInk(canvas, layer, reference) {
  const c = layer.canvas
  const w = canvas.width,
    h = canvas.height
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, w, h)
  if (!c) return
  const scale = Math.min((w - 24) / reference.width, (h - 18) / reference.height, 3)
  ctx.imageSmoothingQuality = 'high'
  const x = 12 + (layer.left - reference.left) * scale
  const y = (h - reference.height * scale) / 2 + (layer.top - reference.top) * scale
  ctx.drawImage(c, x, y, c.width * scale, c.height * scale)
}

export function fontMapPanel({ doc, paint, apply, selection = [], download, focus }) {
  check(doc.compatibility.editable && (!doc.txtCache || doc.textDocument), '此稿的文字记录受保护，请保留原稿')
  const layers = flatten(doc.layers)
    .filter((l) => l.text)
    .reverse()
  const rows = usage(layers)
  check(rows.length, '此文档还没有文字图层')
  const selected = layers.filter((l) => selection.includes(l.id))
  const title = '批量替换字体'
  const aborter = new AbortController()
  const skip = new Set()
  let catalog = new Map(),
    matches = [],
    prepared,
    previewLayers,
    timer,
    serial = 0,
    request = 0,
    presetRequest = 0,
    readPending = false
  let sampleId = rows
    .find((r) => r.name === focus)
    ?.layers.values()
    .next().value
  const { box, q } = floating(
    title,
    `<div class="fmTools">
    <label class="fmSearch">${icon('Search', 15)}<input type="search" name="search" placeholder="查找字体" aria-label="查找字体"></label>
    <label><input type="checkbox" name="missing">仅待复核</label>
    <button data-local ${canReadFaces() ? '' : 'hidden'} title="仅在本机读取字体名和字重">${icon('RotateCw', 15)}<span>读取本机字体</span></button>
  </div>
  <div class="fmTable">
    <div class="fmHead"><span>原稿字体</span><span>替换为</span></div>
    <div class="fmFonts"></div>
    <datalist id="fmLocal"></datalist>
  </div>
  <div class="fmTools fmPresets">
    <button data-suggest title="按字重和字体家族推荐本机可用字体">${icon('Wand', 15)}填入建议</button>
    <button data-reset>清空</button>
    <span class="fmSpace"></span>
    <button data-load>${icon('FolderOpen', 15)}导入方案</button>
    <button data-export>${icon('Download', 15)}导出方案</button>
    <input type="file" data-file accept=".json,application/json" hidden>
  </div>
  <div class="fmFeedback" role="status" hidden></div>
  <div class="fmScope"><strong aria-live="polite"></strong>
    <label ${selected.length ? '' : 'hidden'}><input name="scope" type="checkbox">仅所选图层</label>
  </div>
  <div class="fmImpact">
    <div class="fmLayers"></div>
    <div class="fmCompare">
      <div><span>原稿</span><canvas width="620" height="108"></canvas></div>
      <div><span>替换后</span><canvas width="620" height="108"></canvas></div>
      <small data-measure></small>
    </div>
  </div>
  <div class="fmNote">按原始字体同时替换，保留段落和其他字形样式。锁定与受保护的图层会跳过。</div>`,
    () => {
      check(prepared && !readPending, '请等待预览更新')
      apply(prepared.steps, title, undefined, prepared)
    },
    () => {
      aborter.abort()
      clearTimeout(timer)
      prepared = previewLayers = null
      paint()
    },
  )
  box.classList.add('fontMap')
  box.setAttribute('aria-label', title)
  const commit = q('[data-commit]'),
    list = q('.fmFonts'),
    result = q('.fmLayers')
  q('.actions').insertAdjacentHTML(
    'afterbegin',
    '<label><input type="checkbox" name="live" checked>画布预览</label>',
  )
  commit.textContent = '应用替换'
  commit.disabled = true
  const inputs = []
  const warning = (message = '') => {
    q('.warn').hidden = !message
    q('.warn').textContent = message
  }
  const feedback = (message = '') => {
    q('.fmFeedback').textContent = message
    q('.fmFeedback').hidden = !message
  }
  const count = (s) => {
    q('.fmScope strong').textContent = s
  }
  const mappings = () =>
    rows
      .filter((r) => r.target.trim() && r.target.trim() !== r.name)
      .map((r) => ({ from: r.name, to: r.target.trim(), ...(r.subset ? { glyphs: r.subset } : {}) }))
  const operation = () => ({ op: 'mapFonts', mapping: mappings() })
  const on = (name) => q('[name="' + name + '"]').checked

  list.innerHTML =
    rows
      .map(
        (r, i) => `<div class="fmRow">
    <button data-source="${i}" title="${escape(r.name)}">
      <b>${escape(r.name)}</b><small>核对中…</small>
    </button>
    ${icon('ChevronRight', 14)}
    <div class="fmTarget"><input maxlength="127" list="fmLocal" data-font="${i}" autocomplete="off"
        placeholder="保留原字体" aria-label="替换 ${escape(r.name)}">
      <small></small>
    </div>
    <label class="fmGlyphs" hidden><input type="checkbox" data-glyph="${i}"><span></span><small></small></label>
  </div>`,
      )
      .join('') + '<div class="fmEmpty" hidden>没有符合条件的字体</div>'
  inputs.push(...list.querySelectorAll('[data-font]'))
  const rowEl = (i) => inputs[i].closest('.fmRow')
  function filter() {
    const search = q('[name=search]').value.trim().toLowerCase()
    let visible = 0
    rows.forEach((row, i) => {
      const show =
        (!on('missing') || row.state !== 'exact' || row.absent) &&
        (!search || [row.name, row.family, row.target].some((v) => v?.toLowerCase().includes(search)))
      rowEl(i).hidden = !show
      if (show) visible++
    })
    q('.fmEmpty').hidden = !!visible
  }
  function showCoverage(i) {
    const r = rows[i],
      box = rowEl(i).querySelector('.fmGlyphs')
    const subset = r.subset || r.absent
    box.hidden = !subset
    if (!subset) return
    const text = box.querySelector('small')
    box.querySelector('input').checked = !!r.subset
    box.querySelector('span').textContent = subset === r.absent ? '仅替换缺字' : '仅替换方案指定字符'
    text.textContent = [...subset].slice(0, 18).join(' ') + ([...subset].length > 18 ? ' …' : '')
    text.title = '导出方案时会包含勾选的字符范围'
  }
  function updateTarget(i, status, missing) {
    const r = rows[i],
      to = r.target.trim(),
      info = catalog.get(to)
    const label = inputs[i].nextElementSibling
    const suggest = r.suggestion
    label.textContent = !to
      ? suggest
        ? '建议用 ' + suggest
        : ''
      : to === r.name
        ? '与原字体相同'
        : missing
          ? '替换后仍缺 ' + missing + ' 字'
          : status === 'exact'
            ? info?.display || states.exact
            : !status
              ? '核对中…'
              : states[status] + '，将保留输入的名称'
    label.title = label.textContent
    label.dataset.state = missing ? 'missing' : status || ''
  }
  async function local(refresh) {
    const key = ++request
    q('[data-local]').disabled = true
    q('[data-suggest]').disabled = true
    try {
      const data = await installedFaces(refresh)
      if (key !== request || !box.open) return
      catalog = data.catalog
      const names = [
        ...new Set([
          ...(catalog.size ? catalog.keys() : data.families),
          ...rows.map((r) => r.name),
          ...Object.keys(fontFamilies),
        ]),
      ]
      q('#fmLocal').innerHTML = names
        .map((n) => `<option value="${escape(n)}">${escape(catalog.get(n)?.display || '')}</option>`)
        .join('')
      const checks = await matchLocalFonts(
        rows.map((r) => r.name),
        aborter.signal,
      )
      const coverage = await layerCoverage(layers, checks, aborter.signal)
      const suggestions = new Map()
      for (const [name, row] of coverage) {
        if (key !== request || !box.open) return
        if (row.missing)
          suggestions.set(name, await glyphSuggestion(name, row.absent, catalog, aborter.signal))
      }
      if (key !== request || !box.open) return
      rows.forEach((r, i) => {
        const check = checks.get(r.name)
        r.state = check.status
        r.family = check.family
        r.absent = coverage.get(r.name)?.absent
        r.suggestion = r.absent
          ? suggestions.get(r.name)
          : r.state !== 'exact' && suggestFace(r.name, catalog)
        const source = rowEl(i).querySelector('[data-source] small')
        source.dataset.state = r.absent ? 'missing' : r.state
        source.textContent =
          (r.absent ? '缺 ' + coverage.get(r.name).missing + ' 字' : states[r.state]) +
          ' · ' +
          r.layers.size +
          ' 层 · ' +
          r.count +
          ' 处'
        source.title = source.textContent
        showCoverage(i)
        updateTarget(i)
      })
      q('[data-suggest]').disabled = !rows.some((r) => r.suggestion)
      if (refresh)
        feedback(
          catalog.size
            ? '已读取 ' + catalog.size + ' 种字形，仅在本窗口使用。'
            : '本机字体列表为空，可手动输入 PostScript 名称。',
        )
      filter()
      schedule()
    } catch (e) {
      if (!box.open) return
      feedback('无法读取字体列表，仍可输入字体名。' + e.message)
    } finally {
      if (key === request && box.open) q('[data-local]').disabled = false
    }
  }

  function compare() {
    const match =
      matches.find((m) => m.layer.id === sampleId) ||
      matches.find((m) => !m.blocked && !skip.has(m.layer.id)) ||
      matches[0]
    const first = match?.layer || layers.find((l) => l.id === sampleId) || layers[0]
    const next = previewLayers?.get(first.id) || first
    sampleId = first.id
    for (const b of result.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(+b.dataset.ink === sampleId))
    const left = Math.min(first.left, next.left),
      top = Math.min(first.top, next.top)
    const width = Math.max(...[first, next].map((l) => l.left + (l.canvas?.width || 0))) - left
    const height = Math.max(...[first, next].map((l) => l.top + (l.canvas?.height || 0))) - top
    const frame = { left, top, width, height }
    const canvases = q('.fmCompare').querySelectorAll('canvas')
    previewInk(canvases[0], first, frame)
    previewInk(canvases[1], next, frame)
    const measure = q('[data-measure]')
    const delta = (next.canvas?.width || 0) - (first.canvas?.width || 0)
    const label = next.overset ? '有溢出文字' : delta ? '宽度 ' + (delta > 0 ? '+' : '') + delta + ' px' : ''
    measure.textContent = first.name + (label ? '　·　' + label : '')
    measure.title = measure.textContent
    measure.dataset.state = next.overset ? 'missing' : ''
  }
  function showMatches() {
    const top = result.scrollTop
    result.innerHTML = matches.length
      ? matches
          .map(({ layer, count, blocked }) => {
            const changed = previewLayers?.get(layer.id)
            const label =
              blocked || (changed?.overset ? '有溢出文字' : count + ' 处 · ' + layer.text.text.slice(0, 80))
            return `<div><input type="checkbox" data-layer="${layer.id}" aria-label="包含 ${escape(layer.name)}"
        ${blocked ? 'disabled' : skip.has(layer.id) ? '' : 'checked'}>
        <button data-ink="${layer.id}" title="${escape(layer.name + ' · ' + label)}"><b>${escape(layer.name)}</b>
        <small data-state="${blocked || changed?.overset ? 'missing' : ''}">${escape(label)}</small></button></div>`
          })
          .join('')
      : '<p class="fmEmpty">输入目标字体后，可逐层检查变化</p>'
    result.scrollTop = top
    compare()
  }
  async function preview(key) {
    if (!box.open || key !== serial) return
    let op = operation()
    matches = []
    previewLayers = prepared = null
    warning()
    try {
      q('[data-export]').disabled = !op.mapping.length
      if (op.mapping.length) {
        const scoped = on('scope') ? selected : layers
        matches = typeChanges(scoped, op)
        const chosen = matches.filter((m) => !m.blocked && !skip.has(m.layer.id))
        const checks = await matchLocalFonts([...new Set(op.mapping.map((p) => p.to))], aborter.signal)
        if (!box.open || key !== serial) return
        const coverage = await layerCoverage(
          chosen.map((m) => ({ id: m.layer.id, text: m.source })),
          checks,
          aborter.signal,
        )
        if (!box.open || key !== serial) return
        rows.forEach((r, i) =>
          updateTarget(i, checks.get(r.target.trim())?.status, coverage.get(r.target.trim())?.missing),
        )
        const n = chosen.reduce((total, m) => total + m.count, 0)
        const locked = matches.filter((m) => m.blocked).length
        count(
          n +
            ' 处 · ' +
            chosen.length +
            ' / ' +
            matches.length +
            ' 层' +
            (locked ? ' · ' + locked + ' 层受保护' : ''),
        )
        if (chosen.length) {
          if (on('scope') || chosen.length !== matches.length) {
            check(chosen.length <= 512, '逐层指定时最多可选择 512 层，请缩小范围')
            op.ids = chosen.map((m) => m.layer.id)
          }
          const tmp = snapshot(doc),
            id = applyOperation(tmp, op)
          previewLayers = new Map(flatten(tmp.layers).map((l) => [l.id, l]))
          prepared = { source: doc, steps: [op], results: [id], doc: tmp }
          if (chosen.some((m) => previewLayers.get(m.layer.id).overset))
            warning('部分文字溢出，请在列表中检查文本框或路径。')
        }
      } else {
        count(rows.length + ' 种字体 · ' + layers.length + ' 个文字图层')
        rows.forEach((_, i) => updateTarget(i))
      }
      showMatches()
      paint(on('live') ? prepared?.doc : undefined)
      commit.disabled = !prepared || readPending
    } catch (e) {
      if (!box.open || key !== serial) return
      count('请检查替换方案')
      prepared = previewLayers = null
      warning(e.message)
      showMatches()
      paint()
    }
  }
  function schedule(delay = 0) {
    clearTimeout(timer)
    commit.disabled = true
    const key = ++serial
    prepared = null
    timer = setTimeout(() => preview(key), delay)
  }
  function cancelRead() {
    presetRequest++
    readPending = false
  }
  function fillValues(mapping, clear = false) {
    cancelRead()
    rows.forEach((r, i) => {
      if (clear || mapping.has(r.name)) {
        const rule = mapping.get(r.name)
        r.target = rule?.to || ''
        r.subset = rule?.glyphs ? [...rule.glyphs].join('') : ''
        inputs[i].value = r.target
        showCoverage(i)
        updateTarget(i)
      }
    })
    filter()
    schedule()
  }
  q('[data-local]').onclick = () => local(true)
  q('[data-suggest]').onclick = () => {
    const mapping = new Map(
      rows
        .filter((r, i) => r.suggestion && !r.target.trim() && !rowEl(i).hidden)
        .map((r) => [r.name, { to: r.suggestion, glyphs: r.subset || r.absent }]),
    )
    fillValues(mapping)
    feedback(
      mapping.size
        ? '已为 ' +
            mapping.size +
            ' 种字体填入建议，请检查字重、换行与字形。' +
            ([...mapping.values()].some((r) => r.glyphs) ? '勾选的字符范围会随方案导出。' : '')
        : '没有可填入的建议。',
    )
  }
  q('[data-reset]').onclick = () => {
    skip.clear()
    feedback()
    fillValues(new Map(), true)
  }
  q('[data-load]').onclick = () => q('[data-file]').click()
  q('[data-file]').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    const key = ++presetRequest
    readPending = true
    commit.disabled = true
    try {
      check(file.size <= 1024 * 1024, '字体替换方案文件过大')
      const json = JSON.parse(await file.text())
      if (!box.open || key !== presetRequest) return
      const mapping = readFontPreset(json)
      const found = rows.filter((r) => mapping.has(r.name)).length
      check(found, '原稿里没有方案中的字体')
      fillValues(mapping, true)
      feedback('已载入 ' + found + ' 项替换，忽略 ' + (mapping.size - found) + ' 项原稿中没有的字体。')
    } catch (e) {
      if (box.open && key === presetRequest) feedback('未载入方案。' + e.message)
    } finally {
      if (box.open && key === presetRequest) {
        readPending = false
        commit.disabled = !prepared
      }
    }
  }
  q('[data-export]').onclick = async () => {
    try {
      const data = operation()
      fontMapping(data.mapping)
      const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2))
      if (await download('PhotoSuper-fonts.json', bytes, 'application/json'))
        feedback(
          data.mapping.some((v) => v.glyphs)
            ? '已导出字体名称、替换关系和指定的字符范围。'
            : '已导出字体名称和替换关系，适用于其他稿件。',
        )
    } catch (e) {
      feedback(e.message)
    }
  }
  box.oninput = (e) => {
    const t = e.target
    if (t.name === 'live') return paint(t.checked ? prepared?.doc : undefined)
    if (t.name === 'search' || t.name === 'missing') return filter()
    if (t.dataset.font != null) {
      cancelRead()
      const i = +t.dataset.font
      rows[i].target = t.value
      feedback()
      updateTarget(i)
      schedule(115)
    } else if (t.dataset.glyph != null) {
      cancelRead()
      const i = +t.dataset.glyph
      const r = rows[i]
      r.subset = t.checked ? r.absent : ''
      showCoverage(i)
      feedback(
        t.checked ? '只更换所列字符所在的完整字形。导出方案也会包含这些字符。' : '将替换此字体的所有文字。',
      )
      schedule()
    } else if (t.dataset.layer != null) {
      const id = +t.dataset.layer
      if (t.checked) skip.delete(id)
      else skip.add(id)
      schedule()
    } else if (t.name === 'scope') schedule()
  }
  list.onclick = (e) => {
    const source = e.target.closest('[data-source]')
    if (!source) return
    const i = +source.dataset.source
    sampleId = rows[i].layers.values().next().value
    inputs[i].focus()
    compare()
  }
  result.onclick = (e) => {
    const b = e.target.closest('[data-ink]')
    if (b) {
      sampleId = +b.dataset.ink
      compare()
    }
  }
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      commit.click()
    }
  }
  schedule()
  local(false)
  const start = rows.findIndex((r) => r.name === focus)
  if (start >= 0) inputs[start].focus()
  else q('[name=search]').focus()
}
