import { escape, field, choose, toast, showDialog } from './ui.js'
import { propertyPanel, slider, readSetting, toggle } from './styles-panel.js'
import { check } from '../core/surface.js'
import { documentPattern } from '../core/pattern-sample.js'
import { legacyPatternPanel } from './pattern-migration.js'
import { patternLinked } from '../core/pattern-origin.js'
import { maxPAT, readPAT, writePAT, writeGimp } from '../core/pattern-library.js'
import { definePattern, documentPatterns, addPatterns, patternForEdit } from '../core/pattern-tool.js'

export function thumbnail(canvas, p) {
  const { w, h } = p.bounds
  const n = canvas.width,
    ctx = canvas.getContext('2d'),
    im = ctx.createImageData(n, n)
  const scale = n / Math.max(w, h),
    sample = documentPattern(
      { depth: p.samples?.BYTES_PER_ELEMENT === 4 ? 32 : 16 },
      p,
      scale,
      0,
      (n - w * scale) / 2,
      (n - h * scale) / 2,
    )
  const v = []
  for (let y = 0, i = 0; y < n; y++)
    for (let x = 0; x < n; x++, i += 4) {
      sample(x, y, v)
      for (let k = 0; k < 3; k++) im.data[i + k] = v[k]
      im.data[i + 3] = v[3] * 255
    }
  ctx.putImageData(im, 0, 0)
}
export function patternPanel({ doc, layer, selection, action, download, apply, paint }) {
  if (action === 'smooth') return legacyPatternPanel({ doc, layer, apply, paint, download })
  const editing = action === 'edit'
  const previous = editing ? layer.vectorFill : null
  check(!editing || previous?.type === 'pattern', '请选择图案填充图层')
  const initial = documentPatterns(doc)
  let entries = initial.slice(),
    staged = [],
    index = Math.max(
      0,
      initial.findIndex(({ pattern: p }) => p.id === (previous?.id ?? doc.activePattern)),
    )
  const definition = action === 'define'
  if (definition) {
    const text = selection ? '当前选区' : '整张画布'
    const name = '自定图案 ' + (initial.length + 1)
    return showDialog(
      '定义图案',
      `<div class="patCapture"><canvas width="100" height="100"></canvas><div>
      ${field('名称', 'name', name, 'text', 'autofocus maxlength="255"')}
      ${choose('取样', 'source', { merged: '可见图层', layer: '当前图层' }, 'merged')}
      <div class="muted">${text} · ${selection?.width || doc.width} × ${selection?.height || doc.height} px</div></div></div>`,
      '定义图案',
      (values) =>
        apply(
          {
            op: 'pattern',
            action: 'define',
            id: values.source === 'layer' ? layer.id : undefined,
            name: values.name,
            selection,
          },
          '定义图案',
        ),
      (form) => {
        const draw = () => {
          const canvas = form.querySelector('canvas')
          try {
            const p = definePattern(
              doc,
              { selection, name },
              form.elements.source.value === 'layer' ? layer : null,
            )
            thumbnail(canvas, p.pattern)
            form.querySelector('#formerror').textContent = ''
          } catch (err) {
            canvas.getContext('2d').clearRect(0, 0, 100, 100)
            form.querySelector('#formerror').textContent = err.message
          }
        }
        form.elements.source.onchange = draw
        draw()
      },
    )
  }
  const state = {
    scale: previous?.scale ?? 1,
    angle: previous?.angle ?? 0,
    x: previous?.phase?.x ?? 0,
    y: previous?.phase?.y ?? 0,
    linked: patternLinked(previous),
  }
  const chosen = () => entries[index]?.pattern
  const recent = () =>
    staged.length ? [{ op: 'pattern', action: 'import', library: { entries: staged } }] : []
  const operations = () => {
    const ops = recent(),
      p = chosen()
    const target = q('[name=use]').value
    if (target === 'library') {
      check(ops.length, '请先导入图案或从画面取样')
      return ops
    }
    check(p, '请先导入图案或取样')
    if (target === 'overlay') {
      check(state.scale <= 10, '图案叠加最大缩放为 1000%')
      ops.push({
        op: 'effect',
        id: layer.id,
        kind: 'patternOverlay',
        patternId: p.id,
        scale: state.scale,
        angle: state.angle,
        align: state.linked,
        phaseX: state.x,
        phaseY: state.y,
      })
    } else
      ops.push({
        op: 'patternLayer',
        patternId: p.id,
        ...state,
        ...(target === 'edit' ? { id: layer.id } : { name: p.name, above: layer.id, selection }),
      })
    return ops
  }
  const title = editing ? '编辑图案填充' : action === 'library' ? '图案' : '新建图案填充'
  const choices = {
    ...(editing ? { edit: '更新当前填充' } : {}),
    layer: '新建填充图层',
    overlay: '当前层图案叠加',
    library: '只收藏到文档',
  }
  const captureLabel = selection ? '选区' : '整个画面'
  const body = `<div class="patternLayout">
    <section class="patLibrary"><div class="patTools">
    <input name="search" type="search" aria-label="搜索图案" placeholder="搜索图案">
    <button data-import>导入 PAT</button>
    <input hidden type="file" accept=".pat" name="patFiles" multiple>
    </div>
    <div class="patGrid" role="listbox" aria-label="文档图案"></div>
    <div class="patTools"><span class="muted" data-count></span><span class="grow"></span>
      <select aria-label="导出内容" name="destination"><option value="selected">所选 PAT</option><option value="all">全部 PAT</option><option value="gimp">GIMP PAT</option></select>
      <button data-export>导出</button></div>
    <div class="patDefine">
      ${field('名称', 'tileName', '自定图案 ' + (entries.length + 1), 'text', 'maxlength="255"')}
      ${choose('来源', 'source', { merged: captureLabel + ' · 合并取样', layer: captureLabel + ' · 当前层' }, 'merged')}
      <button data-sample>从${captureLabel}定义</button>
    </div>
    </section><section class="patSettings">
    <div class="row"><strong data-tile></strong><span class="grow"></span><span data-size></span></div>
    <canvas width="352" height="155" aria-label="拖动平铺预览调整图案偏移"></canvas>
    <div class="row"><small class="muted">拖动预览定位 · 双击还原原点</small><span class="grow"></span><button data-reset>重置</button></div>
    ${choose('应用到', 'use', choices, editing ? 'edit' : action === 'library' ? 'library' : 'layer')}
    <div class="settings"></div><small class="muted" data-convert hidden></small><small class="muted" data-note></small>
    </section></div>`
  const { box, q, preview } = propertyPanel({ title, body, doc, paint, apply, ops: operations })
  box.classList.add('patternPanel')
  const tile = q('canvas'),
    grid = q('.patGrid'),
    settings = q('.settings')
  function error(err) {
    q('.warn').hidden = false
    q('.warn').textContent = err.message
  }
  function drawGrid() {
    const term = q('[name=search]').value.trim().toLowerCase()
    const items = entries
      .map(({ pattern: p }, i) => ({ p, i }))
      .filter(({ p }) => p.name.toLowerCase().includes(term))
    grid.innerHTML =
      items
        .map(
          ({ p, i }) =>
            `<button role="option" aria-selected="${i === index}" data-tile-index="${i}" title="${escape(p.name)} · ${p.bounds.w} × ${p.bounds.h}"><canvas width="72" height="72"></canvas><span>${escape(p.name)}</span></button>`,
        )
        .join('') ||
      `<div class="patEmpty">${entries.length ? '没有找到匹配的图案' : '从下方取样，或导入 Photoshop / GIMP 图案库。'}</div>`
    q('[data-count]').textContent = items.length + ' 个图案'
    q('[data-export]').disabled = !entries.length
    grid.querySelectorAll('button').forEach((b) => observer.observe(b))
  }
  const observer = new IntersectionObserver(
    (list) => {
      for (const { isIntersecting, target: b } of list)
        if (isIntersecting) {
          observer.unobserve(b)
          if (b.isConnected) thumbnail(b.querySelector('canvas'), entries[+b.dataset.tileIndex].pattern)
        }
    },
    { root: grid },
  )
  box.addEventListener('close', () => observer.disconnect(), { once: true })
  function controls() {
    const max = Math.max(doc.width, doc.height, 4096, Math.abs(state.x), Math.abs(state.y))
    const effect = q('[name=use]').value === 'overlay'
    settings.innerHTML =
      slider(
        '缩放',
        'scale',
        state.scale,
        1,
        effect ? 1000 : Math.max(1000, state.scale * 100),
        '%',
        1,
        100,
      ) +
      slider('角度', 'angle', state.angle, -360, 360, '°', 0.1) +
      slider('水平偏移', 'x', state.x, -max, max, 'px', 0.1) +
      slider('垂直偏移', 'y', state.y, -max, max, 'px', 0.1) +
      toggle('链接到图层', 'linked', state.linked)
    settings.hidden = q('[name=use]').value === 'library'
  }
  function draw() {
    const p = chosen()
    const ctx = tile.getContext('2d')
    ctx.clearRect(0, 0, tile.width, tile.height)
    q('.warn').hidden = true
    q('[name=live]').disabled = q('[name=use]').value === 'library'
    q('[data-tile]').textContent = p?.name || '未选择图案'
    q('[data-size]').textContent = p
      ? p.bounds.w + ' × ' + p.bounds.h + ' px · ' + entries[index].depth + ' 位'
      : ''
    const info = q('[data-convert]')
    info.hidden = true
    q('[data-commit]').disabled = !p || (q('[name=use]').value === 'library' && !staged.length)
    if (!p) return
    let source = p
    if (q('[name=use]').value === 'edit' && entries[index].depth !== doc.depth) {
      try {
        const draft = { ...doc, patterns: entries.map((e) => e.pattern) }
        const updated = patternForEdit(
          draft,
          {
            type: 'pattern',
            id: p.id,
            scale: state.scale,
            angle: state.angle,
            phase: { x: state.x, y: state.y },
            linked: state.linked,
          },
          previous,
        )
        source = draft.patterns.find((v) => v.id === updated.id)
        info.hidden = false
        info.textContent = '调整参数时使用 ' + doc.depth + ' 位副本，原图案保留在文档中。'
      } catch (err) {
        error(err)
        return
      }
    }
    const sample = documentPattern(doc, source, state.scale, state.angle, state.x, state.y)
    const im = ctx.createImageData(tile.width, tile.height),
      v = []
    for (let y = 0, i = 0; y < tile.height; y++)
      for (let x = 0; x < tile.width; x++, i += 4) {
        sample(x, y, v)
        for (let k = 0; k < 3; k++) im.data[i + k] = v[k]
        im.data[i + 3] = 255 * v[3]
      }
    ctx.putImageData(im, 0, 0)
    if (q('[name=use]').value === 'library') paint()
    else preview()
  }
  function focus(i) {
    index = i
    for (const b of grid.querySelectorAll('[data-tile-index]'))
      b.setAttribute('aria-selected', String(+b.dataset.tileIndex === index))
    grid.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
    draw()
  }
  function insert(rows, notes = []) {
    const candidate = { ...doc }
    addPatterns(candidate, [...staged, ...rows])
    entries = documentPatterns(candidate)
    staged = entries.slice(initial.length)
    q('[name=search]').value = ''
    q('[data-note]').textContent = notes.join(' ') || '本次新增 ' + staged.length + ' 个 · 确定后嵌入文档'
    observer.disconnect()
    drawGrid()
    focus(entries.findIndex((e) => e.pattern.id === rows[0].pattern.id))
  }
  function sample() {
    try {
      const entry = definePattern(
        doc,
        { name: q('[name=tileName]').value, selection },
        q('[name=source]').value === 'layer' ? layer : null,
      )
      insert([entry])
      q('[name=tileName]').value = '自定图案 ' + (entries.length + 1)
    } catch (e) {
      error(e)
    }
  }
  grid.onclick = (e) => {
    const b = e.target.closest('button')
    if (b) focus(+b.dataset.tileIndex)
  }
  grid.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    const buttons = [...grid.querySelectorAll('button')],
      i = buttons.indexOf(e.target)
    const cols = buttons.filter((b) => b.offsetTop === buttons[0].offsetTop).length
    const next = buttons[i + { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key]]
    if (next) {
      e.preventDefault()
      next.focus()
      focus(+next.dataset.tileIndex)
    }
  }
  q('[name=search]').oninput = () => {
    observer.disconnect()
    drawGrid()
  }
  q('[data-sample]').onclick = sample
  q('[data-import]').onclick = () => q('[name=patFiles]').click()
  q('[name=patFiles]').onchange = async (e) => {
    const input = e.target
    try {
      const files = [...input.files],
        rows = [],
        notes = new Set()
      check(files.reduce((sum, f) => sum + f.size, 0) <= maxPAT, '选择的图案文件超过 64 MiB')
      let total = 0,
        precise = 0
      for (const file of files) {
        const lib = readPAT(new Uint8Array(await file.arrayBuffer()))
        if (!box.open) return
        for (const row of lib.entries) {
          total += row.pattern.data.length
          precise += row.pattern.samples?.byteLength || 0
          check(precise <= 192 * 1024 * 1024, '高精度图案过多，请减少文件数量')
          check(total <= 96 * 1024 * 1024, '图案总像素过多，请减少文件数量')
          rows.push(row)
        }
        for (const w of lib.warnings) notes.add(w)
      }
      if (rows.length) insert(rows, [...notes])
    } catch (e) {
      error(e)
    } finally {
      input.value = ''
    }
  }
  q('[data-export]').onclick = async () => {
    try {
      const which = q('[name=destination]').value
      const bytes =
        which === 'gimp' ? writeGimp(chosen()) : writePAT(which === 'all' ? entries : [entries[index]])
      const name =
        which === 'all'
          ? '文档图案'
          : chosen()
              .name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
              .slice(0, 80)
      if (await download((name || '图案') + '.pat', bytes, 'application/octet-stream')) toast('已导出图案')
    } catch (e) {
      error(e)
    }
  }
  settings.oninput = (e) => {
    const item = readSetting(e.target)
    if (item) {
      state[item[0]] = item[1]
      draw()
    }
  }
  q('[name=use]').onchange = () => {
    if (q('[name=use]').value === 'overlay') state.scale = Math.min(10, state.scale)
    controls()
    draw()
  }
  q('[data-reset]').onclick = () => {
    Object.assign(state, { x: 0, y: 0, angle: 0, scale: 1 })
    controls()
    draw()
  }
  let start
  tile.onpointerdown = (e) => {
    if (!chosen() || e.button !== 0) return
    tile.setPointerCapture(e.pointerId)
    start = { x: e.clientX, y: e.clientY, u: state.x, v: state.y }
  }
  tile.onpointermove = (e) => {
    if (!start || !tile.hasPointerCapture(e.pointerId)) return
    const b = tile.getBoundingClientRect()
    state.x = Math.round(start.u + ((e.clientX - start.x) * tile.width) / b.width)
    state.y = Math.round(start.v + ((e.clientY - start.y) * tile.height) / b.height)
    for (const k of ['x', 'y'])
      for (const el of settings.querySelectorAll(`[name=${k}],[data-for=${k}]`)) el.value = state[k]
    draw()
  }
  tile.onlostpointercapture = () => {
    start = null
    controls()
  }
  tile.ondblclick = () => {
    state.x = state.y = 0
    controls()
    draw()
  }
  controls()
  drawGrid()
  focus(index)
}
