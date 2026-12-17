import { segmentation } from './subject-provider.js'
import { compileAction, analyzeAction, layerPaths, targetCandidates } from '../core/action-sequence.js'
import { sampleTable, dataJobs } from '../core/action-data.js'
import { actionBatch } from '../core/action-batch.js'
import { trial } from './canvas-actions.js'
import { renderDocument, openDocument, imageDocument } from '../core/document.js'
import { animatedDocument } from '../core/animation-io.js'
import { displayCanvas } from '../core/color-view.js'
import { scaleForExport } from '../core/bulk-export.js'
import { check } from '../core/surface.js'
import { selectionOverlay } from '../core/selection-preview.js'
import { encode } from './bulk-export.js'
import { icon } from './icons.js'
import { escape, toast } from './ui.js'
import { decodeEmbedded } from './smart-tools.js'
import { decodeImage } from './demo.js'
import { photoshopPath } from '../core/project-path.js'
import { readHeader } from '../core/psd-header.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const strip = (name) => name.replace(/\.[^.]+$/, '')
async function loadFile(file) {
  check(file.size > 0 && file.size <= 512 * 1024 * 1024, '文件过大或为空')
  const name = strip(file.name)
  if (photoshopPath(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    readHeader(bytes)
    return { name, doc: openDocument(bytes) }
  }
  check(/\.(png|apng|jpe?g|gif|webp)$/i.test(file.name), '不支持的文件 · ' + file.name)
  if (/\.(gif|a?png)$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const d = await animatedDocument(bytes, name, decodeEmbedded)
    if (d) return { doc: d, name }
    if (/\.a?png$/i.test(file.name)) return { name, doc: imageDocument(await decodeEmbedded(bytes, 'png'), name) }
  }
  const url = URL.createObjectURL(file)
  try {
    return { name, doc: imageDocument(await decodeImage(url), name) }
  } finally {
    URL.revokeObjectURL(url)
  }
}
const trialAction = (doc, ops) =>
  trial(JSON.stringify(ops), doc, { action: true, decodeEmbedded, segment: segmentation })
function cover(doc) {
  const bitmap = renderDocument(doc)
  let image = displayCanvas(doc, bitmap)
  if (doc.selection) {
    const c = document.createElement('canvas')
    c.width = image.width
    c.height = image.height
    const ctx = c.getContext('2d')
    ctx.drawImage(image, 0, 0)
    ctx.drawImage(selectionOverlay(doc, doc.selection, { opacity: 0.38 }), 0, 0)
    image = c
  }
  return scaleForExport(image, 'png', 1800)
}
function parameter(key, value) {
  const attr = `data-param="${escape(key)}" aria-label="${escape(key)}"`
  const t = typeof value
  const input =
    t === 'boolean'
      ? `<input type="checkbox" ${value ? 'checked' : ''} ${attr}>`
      : t === 'string' && value.includes('\n')
        ? `<textarea ${attr}>${escape(value)}</textarea>`
        : `<input type="${t === 'number' ? 'number' : 'text'}" step="any" value="${escape(value)}" ${attr}>`
  return `<label class="act-setting"><span>${escape(key)}</span>${input}</label>`
}
function targetPicker(key, layers, target, active) {
  const choices = target ? targetCandidates(layers, target) : layers.filter((l) => l.id === active)
  const match = choices.length === 1 ? choices[0] : null
  const name = target ? target.path.join(' / ') : '当前图层'
  return `<label class="act-setting"><span title="${escape(name)}">${escape(name)}</span><select data-bind="${escape(key)}">
 <option value="">${match ? '按名称自动匹配' : choices.length ? '同名 · 请选择' : '未匹配 · 请选择'}</option>
 ${layers
   .filter((l) => !target?.type || target.type === l.type)
   .map(
     (l) =>
       `<option value="${l.id}" ${match === l ? 'selected' : ''}>#${l.id}　${escape(l.path.join(' / '))}</option>`,
   )
   .join('')}</select></label>`
}
export function actionPlayer(host, source, { batch = false, through } = {}) {
  const { tab, tabs, download, commit } = host
  const t = tab(),
    doc = t.doc
  const parsed = analyzeAction(source)
  const { action, params, slots } = parsed
  const rows = layerPaths(doc)
  const prompts = action.steps.flatMap((step, i) =>
    step.disabled || i >= (through ?? Infinity) || (!step.note && !step.dialog)
      ? []
      : [
          `<div class="act-question"><b>第 ${i + 1} 步　${escape(step.label || step.operation?.op)}</b>
    ${step.note ? '<p>' + escape(step.note) + '</p>' : ''}
    ${step.dialog && step.operation ? `<textarea spellcheck="false" rows="5" aria-label="第 ${i + 1} 步参数" data-step="${i}">${escape(JSON.stringify(step.operation, null, 2))}</textarea>` : ''}</div>`,
        ],
  )
  const dialog = document.createElement('dialog')
  dialog.className = 'actionReview'
  dialog.setAttribute('aria-label', batch ? '批处理' : '动作预览')
  const fields = Object.entries(params)
    .map(([k, v]) => parameter(k, v))
    .join('')
  dialog.innerHTML = `<div class="act-header"><div>${icon(batch ? 'Layers' : 'Play', 16)}<strong>${batch ? '批处理' : '动作预览'}</strong><span>${escape(action.name)}${through ? '　·　到第 ' + through + ' 步' : ''}</span></div><button data-key="close" title="关闭">${icon('X')}</button></div>
 <div class="act-content">
  <div class="act-side">
  ${
    batch
      ? `<strong>处理来源</strong>
   <select data-key="mode"><option value="open">所有打开的文档（${tabs.length}）</option><option value="files">选取本机文件</option><option value="table">当前文档 × 数据表</option></select>
   <section data-key="files" hidden><input type="file" data-key="sources" multiple accept=".psd,.psb,.psdt,.pdd,.png,.jpg,.jpeg,.webp,.gif,.apng"></section>
   <section data-key="table" hidden>
    <p>用当前文档做模板。表头对应动作变量，$name 指定输出名。支持 CSV 和制表符分隔。</p>
    <div class="act-inline"><button data-key="example">导出表头</button><button data-key="load">读取数据表</button></div>
    <input data-key="file" type="file" accept=".csv,.tsv,.txt" hidden>
    <textarea spellcheck="false" data-key="csv" aria-label="数据表" rows="5">${escape(sampleTable(params))}</textarea>
   </section>
   <strong>输出格式</strong>
   <select data-key="format"><option value="layered">分层原尺寸 · 沿用 PSD 或 PSB</option><option value="psd">全部转为 PSD</option><option value="psb">全部转为 PSB</option><option value="png">PNG</option><option value="jpg">JPEG</option><option value="webp">WebP</option></select>
   <label class="act-setting" data-key="sizing" hidden><span>最长边</span><input type="number" min="1" max="16384" data-key="max" placeholder="原尺寸"></label>
   <p>完成所有任务后，统一下载图稿、联系表和检查记录。保留原文件。</p>`
      : ''
  }
   ${fields ? '<strong>动作变量</strong>' + fields : ''}
   ${slots.length ? `<div data-key="bindBox"><strong>目标图层</strong>${slots.map((key) => targetPicker(key, rows, action.targets?.[key], t.id)).join('')}</div>` : ''}
   ${batch ? '<p data-key="bindHint">按名称和组路径逐份匹配。外部文件以顶层为当前图层。</p>' : ''}
   ${prompts.length ? prompts.join('') + '<label class="act-ack"><input data-key="ack" type="checkbox">已核对这些提示和参数</label>' : ''}
   <strong>回放步骤</strong>
   <ol>${action.steps
     .slice(0, through)
     .map(
       (s) =>
         `<li class="${s.disabled ? 'disabled' : ''}">${escape(s.label || s.operation?.op || s.unavailable)}${s.disabled ? ' · 关闭' : ''}${s.unavailable || s.caution ? '<small class="' + (s.unavailable ? 'blocked' : '') + '">' + escape(s.unavailable || s.caution) + '</small>' : ''}</li>`,
     )
     .join('')}</ol>
  </div>
  <div class="act-stage"><div data-key="picture" class="act-picture"><span>等待预览</span></div>
   <div class="act-stagebar"><span data-key="size"></span>${batch ? '<button data-key="back" aria-label="上一份" disabled>' + icon('ChevronLeft', 15) + '</button><button data-key="sheet" disabled>逐张查看</button><button data-key="forward" aria-label="下一份" disabled>' + icon('ChevronRight', 15) + '</button>' : '<button data-key="before" disabled>查看原稿</button>'}</div>
  </div>
 </div>
 <div class="act-foot"><span role="status" data-key="status"></span><button data-key="cancel">取消</button><button data-key="run">${batch ? '生成预览' : '重新预览'}</button><button data-key="apply" class="primary" disabled>${batch ? '下载 ZIP' : '应用动作'}</button></div>`
  const ui = Object.fromEntries([...dialog.querySelectorAll('[data-key]')].map((b) => [b.dataset.key, b]))
  let serial = 0,
    ready = null,
    before = false,
    closed = false,
    card = -1
  const tell = (message, error = false) => {
    ui.status.textContent = message
    ui.status.classList.toggle('bad', error)
  }
  const current = () => {
    check(!closed && tab() === t && t.doc === doc, '文档已切换，请重新预览')
  }
  function invalidate() {
    serial++
    ready = null
    ui.apply.disabled = true
    ui.run.disabled = false
    if (batch) ui.back.disabled = ui.forward.disabled = ui.sheet.disabled = true
    if (!batch) ui.before.disabled = true
    ui.picture.classList.add('stale')
    tell('设置已更改，请重新预览。')
  }
  function updateOptions() {
    if (!batch) return
    const main = ui.mode.value === 'table'
    ui.table.hidden = !main
    ui.files.hidden = ui.mode.value !== 'files'
    ui.sizing.hidden = ['layered', 'psd', 'psb'].includes(ui.format.value)
    if (ui.bindBox) ui.bindBox.hidden = !main
    ui.bindHint.hidden = main
  }
  function setup() {
    const activeParams = {},
      targets = {}
    let active = t.id
    for (const el of dialog.querySelectorAll('[data-param]')) {
      const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? el.valueAsNumber : el.value
      activeParams[el.dataset.param] = v
    }
    if (!batch || ui.mode.value === 'table')
      for (const el of dialog.querySelectorAll('[data-bind]')) {
        if (!el.value) continue
        if (el.dataset.bind === 'active') active = Number(el.value)
        else targets[el.dataset.bind] = Number(el.value)
      }
    const task = structuredClone(action)
    for (const el of dialog.querySelectorAll('[data-step]'))
      task.steps[Number(el.dataset.step)].operation = JSON.parse(el.value)
    return { task, values: { params: activeParams, targets, active, acknowledge: true } }
  }
  function paint(image) {
    const c = document.createElement('canvas')
    c.width = image.width
    c.height = image.height
    c.getContext('2d').drawImage(image, 0, 0)
    ui.picture.classList.remove('stale')
    ui.picture.replaceChildren(c)
  }
  function showCard(i) {
    if (!ready) return
    const count = ready.cards.length
    card = i === -1 ? -1 : (i + count) % count
    const item = ready.cards[card]
    ui.back.disabled = ui.forward.disabled = ui.sheet.disabled = false
    ui.sheet.textContent = item ? '联系表' : '逐张查看'
    ui.size.textContent = item
      ? card + 1 + ' / ' + count + '　' + item.name
      : count + ' 份　·　' + (ready.archive.length / 1048576).toFixed(2) + ' MiB'
    ui.size.title = ui.size.textContent
    paint(item?.image || ready.sheet)
  }
  async function archive(task, values, index) {
    let jobs = []
    const mode = ui.mode.value
    if (mode === 'files') {
      jobs = [...ui.sources.files].map((file) => ({ file, params: values.params }))
    } else if (mode === 'table') {
      jobs = dataJobs(ui.csv.value, params).map((row) => {
        check(!row.input, '画布模式使用当前文档，请移除 $input 列')
        return { ...row, ...values, params: { ...values.params, ...row.params }, source: doc }
      })
    } else
      jobs = tabs.map((tab) => ({
        source: tab.doc,
        name: strip(tab.name),
        active: tab.id,
        params: values.params,
      }))
    check(jobs.length, '请先选择文件')
    const format = ui.format.value
    const maxSize =
      !['layered', 'psd', 'psb'].includes(format) && ui.max.value ? ui.max.valueAsNumber : undefined
    if (maxSize !== undefined)
      check(Number.isInteger(maxSize) && maxSize >= 1 && maxSize <= 16384, '最长边需要 1 至 16384 像素')
    return actionBatch(
      task,
      jobs,
      { format, maxSize, acknowledge: true },
      {
        load: (job) => (job.file ? loadFile(job.file) : { doc: job.source, name: job.name }),
        apply: async (d, ops) => (await trialAction(d, ops)).doc,
        encode,
        progress: async (i, n) => {
          check(index === serial && !closed, '批处理已取消')
          tell('正在处理 ' + i + ' / ' + n)
          await tick()
        },
      },
    )
  }
  async function run() {
    const index = ++serial
    ready = null
    ui.apply.disabled = ui.run.disabled = true
    if (ui.before) ui.before.disabled = true
    tell('生成预览…')
    ui.picture.classList.add('stale')
    try {
      current()
      const { task, values } = setup()
      await tick()
      if (batch) {
        const result = await archive(task, values, index)
        if (index !== serial) return
        ready = result
        showCard(-1)
        tell('所有结果均已生成。原稿保持不变。')
      } else {
        const plan = compileAction(task, doc, values, { through })
        const trial = await trialAction(doc, plan.ops)
        if (index !== serial) return
        current()
        ready = { ...trial, plan }
        before = false
        ui.before.disabled = false
        ui.before.textContent = '查看原稿'
        paint(cover(trial.doc))
        ui.size.textContent =
          trial.doc.width + ' × ' + trial.doc.height + ' px　·　' + trial.doc.mode + ' / ' + trial.doc.depth
        tell('已预览 ' + plan.ops.length + ' 步，应用后可一次撤销。')
      }
      ui.apply.disabled = !!ui.ack && !ui.ack.checked
      if (ui.apply.disabled) tell('请先核对提示和参数。')
    } catch (e) {
      if (index === serial && !closed) {
        ready = null
        ui.apply.disabled = true
        tell(e.message, true)
      }
    } finally {
      if (index === serial) ui.run.disabled = false
    }
  }
  ui.cancel.onclick = ui.close.onclick = () => dialog.close()
  ui.run.onclick = run
  ui.apply.onclick = async () => {
    if (!ready || ui.apply.disabled) return
    ui.apply.disabled = true
    try {
      current()
      if (batch) {
        const ok = await download('PhotoSuper-Batch.zip', ready.archive, 'application/zip')
        if (!ok) {
          ui.apply.disabled = false
          return
        }
        toast('批处理已导出')
      } else commit(ready.commands, action.name)
      dialog.close()
    } catch (e) {
      ui.apply.disabled = false
      tell(e.message, true)
    }
  }
  if (batch) {
    ui.sheet.onclick = () => showCard(card === -1 ? 0 : -1)
    ui.back.onclick = () => showCard(card < 1 ? (ready?.cards.length || 1) - 1 : card - 1)
    ui.forward.onclick = () => showCard(card + 1)
    ui.picture.onclick = () => showCard(card + 1)
    ui.picture.title = '查看下一份'
    ui.picture.style.cursor = 'pointer'
    ui.example.onclick = () =>
      download(
        'PhotoSuper-Data.csv',
        new TextEncoder().encode('\uFEFF' + sampleTable(params)),
        'text/csv',
      ).catch((e) => tell(e.message, true))
    ui.load.onclick = () => ui.file.click()
    ui.file.onchange = async () => {
      const f = ui.file.files[0]
      if (!f) return
      try {
        check(f.size <= 8_000_000, '数据表过大')
        ui.csv.value = await f.text()
        invalidate()
      } catch (e) {
        tell(e.message, true)
      }
      ui.file.value = ''
    }
  } else
    ui.before.onclick = () => {
      if (!ready) return
      before = !before
      paint(cover(before ? doc : ready.doc))
      ui.before.textContent = before ? '查看结果' : '查看原稿'
    }
  dialog.addEventListener('input', (e) => {
    if (e.target === ui.ack) {
      ui.apply.disabled = !ui.ack.checked || !ready
      if (ready) tell(ui.ack.checked ? '提示已核对，可以应用。' : '请先核对提示和参数。')
      return
    }
    if (ui.ack) ui.ack.checked = false
    invalidate()
    updateOptions()
  })
  dialog.addEventListener('paste', (e) => e.stopPropagation())
  dialog.addEventListener(
    'close',
    () => {
      closed = true
      serial++
      ready = null
      dialog.remove()
    },
    { once: true },
  )
  document.body.append(dialog)
  dialog.showModal()
  updateOptions()
  if (!batch) run()
  else tell('选择来源与输出格式后生成预览。')
  return dialog
}
