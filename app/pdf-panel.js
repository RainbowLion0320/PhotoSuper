import { startPdf } from '#pdf-reader'
import { check } from '../core/surface.js'
import { isPdf } from '../core/pdf-objects.js'
import { originalPdf } from '../core/pdf-layers.js'
import { pdfCanLayer } from '../core/pdf-write.js'
import { pdfBoxes, renderSize, pageNumbers } from '../core/pdf-view.js'
import { privatePages, importPdf, pageCanvas, pdfMaterial } from '../core/pdf-import.js'
import { $, choose, field, escape, showDialog, options, onDialogClose } from './ui.js'
import { preview, film, bindFilm } from './page-film.js'
import { makePdfBook } from './background-save.js'

const tick = (key, title, checked = false) =>
  `<label class="pdfCheck"><input type="checkbox" name="${key}" ${checked ? 'checked' : ''}> ${title}</label>`
const afterClose = () => new Promise((resolve) => onDialogClose($('#modal form'), resolve))
const baseName = (s) => s.replace(/\.[^.]+$/, '')
const hidden = (control, hide) => {
  control.disabled = hide
  control.closest('label').hidden = hide
}

async function unlock(bytes, name) {
  check(isPdf(bytes), '请选择 PDF 或包含 PDF 兼容内容的 Illustrator 文件')
  try {
    return await startPdf(bytes)
  } catch (error) {
    if (error.code !== 'PDF_PASSWORD') throw error
    let reader,
      working = false
    showDialog(
      '打开加密 PDF',
      `<p>${escape(name)}</p>${field('打开密码', 'pass', '', 'password', 'autofocus autocomplete="off" maxlength="255"')}<p class="note">仅在本机解锁。关闭此窗口时清除密码。</p>`,
      '打开',
      async ({ pass }) => {
        if (working) return false
        working = true
        const form = $('#modal form')
        try {
          const r = await startPdf(bytes, pass)
          if (!form.isConnected || !$('#modal').open) {
            r.close()
            return false
          }
          reader = r
        } catch (e) {
          if (form.isConnected && $('#modal').open) throw e
          return false
        } finally {
          working = false
          form.elements.pass.value = ''
        }
      },
      (form) =>
        onDialogClose(form, () => {
          form.elements.pass.value = ''
        }),
    )
    await afterClose()
    return reader
  }
}

export async function openPdfFile(file, onOpen, single = false, smart) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const reader = await unlock(bytes, file.name)
  if (!reader) return
  try {
    const summary = await reader.call('summary')
    check(!smart || !summary.encrypted, '加密的 PDF 只能按页面或内嵌图像打开')
    const service = { reader, privateInfo: privatePages(bytes) }
    const result = await pickPages(bytes, file.name, service, summary, single, smart)
    if (smart) return result
    for (const pair of result || []) onOpen(...pair)
  } finally {
    reader.close()
  }
}

const sizes = (name, label) =>
  `<label class="field"><span>${label}</span><input name="${name}" type="number" min="1" max="16384" step="1" placeholder="自动"></label>`
async function pickPages(bytes, name, service, summary, single, smart) {
  const { count, encrypted } = summary
  const { reader, privateInfo } = service
  const initial = Math.max(1, Math.min(count, smart?.page || 1))
  const canOpen = !single && !smart
  const limit = canOpen ? 32 : 1
  let current = initial,
    stamp = 0,
    renders = 0,
    active = true,
    working = false,
    form,
    result
  const first = privateInfo.info(current)
  const modes = smart
    ? { smart: 'PDF 智能对象' }
    : {
        ...(canOpen && !encrypted && { auto: '自动 · 优先打开分层原稿' }),
        ...(canOpen && first.layered && { layers: 'Photoshop 图层' }),
        ...(canOpen && first.attachment && { attachment: '提取分层源稿' }),
        page: '页面 · 栅格化',
        image: '图像 · 提取内嵌位图',
        ...(canOpen && !encrypted && { smart: '置入为智能对象' }),
      }
  const initialMode = smart
    ? 'smart'
    : first.layered && canOpen
      ? 'layers'
      : first.attachment && canOpen
        ? 'attachment'
        : 'page'
  const html = `<div class="profileSplit tiffLayout pdfLoad">
 <section class="proofSample">
   <div class="pdfHeading"><strong>${escape(name)}</strong><small>PDF ${summary.version || ''} · ${count} 页</small></div>
   <div class="proofImage"><canvas></canvas><div><span data-page-label></span><span data-dimensions></span></div></div>
   <div class="pdfRail"><button type="button" data-delta="-1" aria-label="上一页">‹</button><div data-thumbs></div><button type="button" data-delta="1" aria-label="下一页">›</button></div>
   <span class="note" data-selection>${canOpen ? '选择页面缩略图，按住 ⇧ 可连续选取。' : '选择一个页面。'}</span>
 </section>
 <section class="proofFields">
   ${field(canOpen ? '页码范围' : '页码', 'pages', String(initial), 'text', 'maxlength="640" placeholder="1, 3-6"')}
   ${choose('打开方式', 'mode', modes, initialMode)}
   ${choose('图像', 'image', {}, '')}
   <fieldset data-raster class="modeFields">
     ${choose('裁切到', 'box', pdfBoxes, smart?.box || 'crop')}
     ${field('分辨率', 'resolution', smart?.resolution || 144, 'number', 'min="1" max="32000" step="any" title="像素 / 英寸"')}
     ${
       smart
         ? ''
         : `<div class="modeGrid">${sizes('width', '宽 px')}${sizes('height', '高 px')}</div>${tick('constrain', '约束比例', true)}
      ${choose('模式', 'colorMode', { RGB: 'RGB 颜色', Grayscale: '灰度', Lab: 'Lab 颜色', CMYK: 'CMYK 颜色' }, 'RGB')}
      ${choose('位深', 'depth', { 8: '8 位 / 通道', 16: '16 位 / 通道', 32: '32 位 / 通道' }, '8')}`
     }
     ${tick('antialias', '消除锯齿', true)}${tick('annotations', '包括可见批注')}${tick('white', '以白色填充透明区域')}
   </fieldset>
   <div class="note" data-details role="status"></div>
 </section></div>`
  const q = (s) => form.querySelector(s)
  const f = () => form.elements
  const pages = () => pageNumbers(f().pages.value, count, limit)
  const setError = (s) => {
    if (active) q('#formerror').textContent = s
  }
  function requested(page) {
    const mode = f().mode.value
    if (mode !== 'auto') return mode
    const detail = privateInfo.info(page)
    return detail.layered ? 'layers' : detail.attachment ? 'attachment' : 'page'
  }
  function params(page) {
    const fields = f(),
      mode = requested(page)
    if (['layers', 'attachment'].includes(mode)) return { page, mode }
    const opts = { mode, page, resolution: fields.resolution.valueAsNumber }
    if (mode === 'image') {
      check(fields.image.value, '此页面没有可提取的图像')
      opts.image = +fields.image.value
    } else opts.box = fields.box.value
    if (mode !== 'smart')
      Object.assign(opts, {
        white: fields.white.checked,
        antialias: fields.antialias.checked,
        annotations: fields.annotations.checked,
      })
    if (!smart) {
      for (const k of ['width', 'height']) if (fields[k].value) opts[k] = fields[k].valueAsNumber
      opts.constrain = fields.constrain.checked
      opts.colorMode = fields.colorMode.value
      opts.depth = +fields.depth.value
    }
    return opts
  }
  function navigate(n, extend) {
    if (n < 1 || n > count || working) return
    f().pages.value = extend && canOpen ? current + '-' + n : String(n)
    current = n
    refresh()
  }
  let stripStart = 0
  async function filmstrip() {
    const start = Math.max(1, Math.min(count - 4, current - 2))
    const selected = pages()
    q('[data-delta="-1"]').disabled = current === 1
    q('[data-delta="1"]').disabled = current === count
    if (start !== stripStart) {
      stripStart = start
      q('[data-thumbs]').replaceChildren()
      for (let i = start; i <= Math.min(count, start + 4); i++) {
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.page = i
        b.innerHTML = `<canvas width="70" height="54"></canvas><small>${i}</small>`
        b.setAttribute('aria-label', '预览第 ' + i + ' 页')
        b.onclick = (e) => navigate(i, e.shiftKey)
        q('[data-thumbs]').append(b)
      }
    }
    const list = Array.from(q('[data-thumbs]').children)
    for (const b of list) b.setAttribute('aria-pressed', selected.includes(+b.dataset.page))
    const ticket = ++renders
    for (const b of list) {
      if (b.dataset.loaded) continue
      const n = +b.dataset.page
      try {
        const thumb = await reader.call('render', { page: n, resolution: 72, maxEdge: 140 })
        if (ticket !== renders || !active) return
        b.querySelector('canvas').replaceWith(pageCanvas(thumb))
        b.dataset.loaded = 'true'
      } catch (e) {
        b.title = e.message
      }
    }
  }
  let lastImages, docKey, doc
  function getDoc(p) {
    const key = p.page + '/' + p.mode
    if (doc && key === docKey) return doc
    docKey = key
    return (doc = importPdf(bytes, name, p, service))
  }
  async function refresh() {
    if (working || !active) return
    const id = ++stamp
    setError('')
    try {
      const numbers = pages(),
        fields = f()
      if (!numbers.includes(current)) current = numbers[0]
      const page = current,
        mode = requested(page),
        info = privateInfo.info(page)
      const raster = !['layers', 'attachment'].includes(mode)
      q('[data-raster]').hidden = q('[data-raster]').disabled = !raster
      hidden(fields.image, mode !== 'image')
      hidden(fields.box, mode === 'image')
      hidden(fields.white, mode === 'smart')
      for (const key of ['annotations', 'antialias'])
        hidden(fields[key], mode === 'smart' || mode === 'image')
      if (!smart) {
        const restricted = ['Lab', 'CMYK'].includes(fields.colorMode.value)
        fields.depth.lastElementChild.disabled = restricted
        if (restricted && fields.depth.value === '32') fields.depth.value = '16'
      }
      q('[data-selection]').textContent =
        numbers.length > 1
          ? '将打开 ' + numbers.length + ' 份独立文档 · 按页码输入顺序'
          : canOpen
            ? '点击缩略图或输入页码，⇧ 连选。可输入 1,3-6。'
            : '选择一个页面。'
      q('[data-page-label]').textContent = `第 ${page} / ${count} 页`
      const pageInfo = await reader.call('info', page)
      if (id !== stamp || !active) return
      if (lastImages !== page) {
        lastImages = page
        fields.image.innerHTML = options(
          Object.fromEntries(
            pageInfo.images.map((i) => [i.image, `图像 ${i.image} · ${i.width} × ${i.height} px`]),
          ),
          '1',
        )
        if (!pageInfo.images.length) fields.image.innerHTML = '<option value="">此页无图像</option>'
      }
      if (canOpen && !encrypted) {
        for (const [key, text] of [
          ['layers', 'Photoshop 图层'],
          ['attachment', '提取分层源稿'],
        ]) {
          const has = key === 'layers' ? info.layered : info.attachment
          const item = Array.from(fields.mode.options).find((o) => o.value === key)
          if (!item && has) fields.mode.add(new Option(text, key))
          if (item) item.disabled = !has && item.value !== fields.mode.value
        }
      }
      filmstrip().catch((e) => {
        if (id === stamp) setError(e.message)
      })
      const opts = params(page)
      let dimensions
      if (raster) {
        const target = renderSize(pageInfo, opts)
        dimensions = target.width + ' × ' + target.height + ' px'
        const bitmap = await reader.call('render', { ...opts, maxEdge: 800 })
        if (id !== stamp || !active) return
        q('canvas').replaceWith(pageCanvas(bitmap))
      } else {
        const d = await getDoc(opts)
        if (id !== stamp || !active) return
        dimensions = d.width + ' × ' + d.height + ' · ' + d.mode + '/' + d.depth
        preview(d, q('canvas'))
      }
      q('[data-dimensions]').textContent = dimensions
      const detail = []
      if (pageInfo.rotation) detail.push('页面已旋转 ' + pageInfo.rotation + '°。')
      if (mode === 'layers') detail.push('按原始位深读取 Photoshop 数据。PDF 页面外观可能与保存的图层不同。')
      else if (mode === 'attachment')
        detail.push('此页包含 PhotoSuper 分层源稿。校验 SHA-256 后打开 PSD / PSB。')
      else {
        if (info.layered || info.attachment) detail.push('此页另有分层原稿。')
        if (mode === 'smart') detail.push('保留完整 PDF 和其他页，可更换页码与裁切框。预览使用透明背景。')
        else if (mode === 'image') detail.push('按图片自身方向读取。透明度取自图像蒙版。')
        else detail.push('页面大小按像素 / 英寸计算。页面先解码为 8 位 RGB。')
        if (!pageInfo.boxes[opts.box] && mode !== 'image') detail.push('该边界框缺失，使用裁切框。')
      }
      if (encrypted) detail.push('当前输出不带密码。')
      q('[data-details]').textContent = detail.join(' ')
    } catch (e) {
      if (id === stamp) setError(e.message)
    }
  }
  showDialog(
    smart ? '选取 PDF 智能对象页面' : '导入 PDF',
    html,
    smart ? '置入页面' : single ? '置入图片' : '打开',
    async () => {
      if (working) return false
      const submit = q('[type=submit]')
      try {
        const list = pages().map(params)
        check(list.length === 1 || list.every((p) => !p.image), '提取图像时请只选一页')
        check(
          list.length === 1 ||
            list.every((p) => p.mode !== 'smart') ||
            bytes.length * list.length <= 320 * 1048576,
          '智能对象会保存整份 PDF，请分批打开',
        )
        working = submit.disabled = true
        ++stamp
        ++renders
        const docs = []
        let total = 0
        for (const [i, p] of list.entries()) {
          q('[data-details]').textContent = `正在读取第 ${p.page} 页 · ${i + 1} / ${list.length}`
          if (smart) {
            const bitmap = await reader.call('render', p)
            if (!active) return false
            result = pdfMaterial(bytes, name, bitmap)
            return
          }
          const d = await getDoc(p)
          if (!active) return false
          total += d.width * d.height * (4 + Math.max(1, d.layers.length) * 4) * Math.max(1, d.depth / 8)
          check(list.length === 1 || total <= 384 * 1048576, '页面和图层较多，请分批打开')
          const suffix = d.pdf?.layered ? '.pdf' : d.psb ? '.psb' : '.psd'
          const label =
            baseName(name) +
            (count > 1 ? ' · ' + p.page : '') +
            (p.image ? ' · 图像 ' + p.image : '') +
            suffix
          docs.push([d, label])
        }
        result = docs
      } catch (error) {
        if (!active) return false
        q('[data-details]').textContent = '请调整所选页面或导入方式。'
        throw error
      } finally {
        working = submit.disabled = false
      }
    },
    (el) => {
      form = el
      for (const button of el.querySelectorAll('[data-delta]'))
        button.onclick = () => navigate(current + Number(button.dataset.delta))
      el.oninput = refresh
      onDialogClose(el, () => {
        active = false
      })
      refresh()
    },
  )
  await afterClose()
  return result
}

export function pdfPanel({ tab, tabs, book = false, download, validate, done }) {
  const doc = tab.doc,
    original = !book && originalPdf(doc)
  const entries = (book ? tabs : [tab]).map((t) => ({
    tab: t,
    doc: t.doc,
    name: baseName(t.name),
    width: t.doc.width,
    height: t.doc.height,
    bits: t.doc.depth,
    layered: pdfCanLayer(t.doc),
    selected: !book || !t.nested,
  }))
  const html = `<div class="profileSplit tiffLayout pdfSave">
 <section class="proofSample">
   <div class="proofImage"><canvas></canvas></div>
   <span class="note" data-page-info></span>
   ${book ? film(entries, true) : ''}
 </section>
 <section class="proofFields">
   ${book ? '<strong>每个标签页存为一页</strong>' : original ? choose('保存范围', 'format', { all: '原始 PDF · 全部页面', page: '重新写入当前页' }, 'all') : ''}
   <fieldset data-options class="modeFields">
     ${choose('兼容性', 'source', { layers: '保留 Photoshop 编辑功能', attach: '附加 PSD / PSB 源稿', both: '保留图层并附加源稿', flat: '仅页面外观' }, book ? 'flat' : pdfCanLayer(doc) ? 'layers' : 'attach')}
     ${choose('压缩', 'compression', { zip: 'ZIP · 无损', jpeg: 'JPEG · 有损' }, 'zip')}
     ${field('品质', 'quality', 92, 'number', 'min="1" max="100"')}
     ${tick('srgb', '将页面转为 sRGB / 8 位')}
     ${tick('metadata', '嵌入 XMP 文件信息')}
     ${tick('searchable', '允许搜索和复制可见文字')}
     ${tick('preserve', '合成图未变时保留原页面绘图', true)}
     ${tick('spots', '输出专色版')}
     ${tick('clip', '使用文档剪贴路径')}
     ${tick('marks', '添加裁切标记')}
     ${field('出血 pt', 'bleed', 0, 'number', 'min="0" max="1440" step="any"')}
   </fieldset>
   <div class="note" data-summary></div>
   <div class="note" data-save-info role="status"></div>
 </section>
 </div>`
  const controller = new AbortController(),
    { signal } = controller
  let form,
    selected = () => entries,
    working = false
  const q = (s) => form.querySelector(s)
  const settings = () => {
    const f = form.elements
    const layers = ['layers', 'both'].includes(f.source.value)
    const attach = ['attach', 'both'].includes(f.source.value)
    return {
      layers,
      attach,
      srgb: f.srgb.checked,
      metadata: layers || f.metadata.checked,
      compression: f.compression.value,
      quality: f.quality.valueAsNumber,
      searchable: f.searchable.checked && !f.clip.checked,
      preservePage: f.preserve.checked && !f.preserve.disabled,
      clip: f.clip.checked,
      spots: f.spots.checked,
      marks: f.marks.checked,
      bleed: f.bleed.valueAsNumber,
    }
  }
  showDialog(
    book ? '导出多页 PDF' : '存储 Photoshop PDF 副本',
    html,
    '存储副本',
    async () => {
      if (working) return false
      const submit = q('[type=submit]'),
        status = q('[data-save-info]')
      const list = selected()
      check(list.length, '至少选择一个标签页')
      for (const p of list) {
        check(p.tab.doc === p.doc, '请重新打开保存面板')
        validate(p.tab)
      }
      const exact = form.elements.format?.value === 'all',
        opts = settings()
      const state = tab.states[tab.index]
      working = submit.disabled = true
      try {
        status.textContent = '正在生成 PDF 并读回校验…'
        const { bytes, pages } = exact ? { bytes: original } : await makePdfBook(list, signal, opts)
        if (signal.aborted) return false
        const name = baseName(tab.name) + (book ? ' - 多页' : ' - 副本') + '.pdf'
        status.textContent = (bytes.length / 1048576).toFixed(2) + ' MiB · ' + (exact ? '原始文件' : '已校验')
        if (!(await download(name, bytes, 'application/pdf'))) return false
        const stats = pages?.map((p) => p.searchable).filter(Boolean)
        const summary = stats?.length
          ? '可搜索文字 ' + stats.reduce((n, v) => n + v.layers, 0) +
            ' 层 · 跳过 ' + stats.reduce((n, v) => n + v.skipped, 0) + ' 层'
          : ''
        done(name, !book && !tab.nested && (exact || opts.layers || opts.attach) ? state : null, summary)
      } catch (error) {
        if (signal.aborted) return false
        status.textContent = ''
        throw error
      } finally {
        working = submit.disabled = false
      }
    },
    (el) => {
      form = el
      const f = el.elements
      function update() {
        const exact = f.format?.value === 'all'
        const list = selected()
        const o = settings()
        const jpeg = o.compression === 'jpeg'
        q('[data-options]').hidden = q('[data-options]').disabled = exact
        hidden(f.quality, !jpeg)
        f.metadata.disabled = o.layers
        if (o.layers && !f.metadata.checked) {
          f.metadata.checked = true
          f.metadata.dataset.auto = 'true'
        }
        if (!o.layers && f.metadata.dataset.auto) {
          f.metadata.checked = false
          delete f.metadata.dataset.auto
        }
        f.searchable.disabled = o.clip
        f.preserve.disabled = !o.layers || o.searchable || o.srgb || o.spots || o.clip || o.marks || !!o.bleed || jpeg
        f.preserve.closest('label').hidden = !list.some((p) => p.doc.pdf?.layered)
        const notes = []
        if (exact) notes.push('逐字节另存原始 PDF，包括其他页面、批注和可能存在的附件。')
        else {
          if (doc.pdf?.pages > 1 && !book) notes.push('仅存储第 ' + doc.pdf.page + ' 页。')
          if (o.layers && list.some((p) => !p.layered)) notes.push('部分文档只支持附加源稿或仅页面外观。')
          if (o.layers || o.attach)
            notes.push(
              '分层内容含隐藏图层和原始文件信息。' +
                (o.attach ? '在 Photoshop 使用附件前需先提取源稿。' : '请保留 PSD 原稿。'),
            )
          else notes.push(o.metadata ? '仅输出页面和文件信息。' : '仅输出页面，无分层数据与 XMP。')
          if (jpeg && !o.srgb && list.some(({ doc: d }) => !['RGB', 'Grayscale', 'CMYK'].includes(d.mode) || d.depth !== 8))
            notes.push('JPEG 支持 8 位灰度、RGB、CMYK，其他模式请勾选转为 sRGB。')
          if (o.searchable)
            notes.push('重建页面并写入可复制文字。跳过隐藏、被遮挡或无法完整排版的文字层。公开前请确认没有敏感内容。')
          if (o.clip) notes.push('使用剪贴路径时关闭文字搜索。')
          if (o.spots) notes.push('专色叠印预览为近似效果。')
          if (o.bleed || o.marks) notes.push('从现有画面边缘向内设置成品框，1 pt = 1/72 英寸。')
        }
        q('[data-summary]').textContent = notes.join(' ')
      }
      function show(p) {
        preview(p.doc, q('canvas'))
        q('[data-page-info]').textContent = `${p.name} · ${p.width} × ${p.height} · ${p.doc.mode}/${p.bits}`
        update()
      }
      if (book) selected = bindFilm(el, entries, show)
      else show(entries[0])
      el.oninput = update
      if (book) q('[data-all-pages]').addEventListener('click', update)
      onDialogClose(el, () => controller.abort())
      update()
    },
  )
}
