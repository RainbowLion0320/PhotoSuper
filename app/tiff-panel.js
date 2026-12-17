import { $, choose, field, showDialog, onDialogClose } from './ui.js'
import { preview, film, bindFilm } from './page-film.js'
import { openDocument, withGroupState } from '../core/document.js'
import { check } from '../core/surface.js'
import { canSaveAppearance, photoshopRisks, riskSummary } from '../core/adjustment-risk.js'
import { mapInkCopy } from '../core/map-handoff.js'
import { inkOption } from './map-ink-option.js'
import { pageList } from '../core/tiff-ifd.js'
import { nativeTiff } from '../core/tiff-read.js'
import { makeTiffCopy, makeTiffBook, makeVersionCopy } from './background-save.js'

export async function openTiffFile(file, onOpen, place = false) {
  const bytes = new Uint8Array(await file.arrayBuffer()),
    pages = pageList(bytes)
  const label = (v) =>
    pages.length === 1 ? file.name : file.name.replace(/\.tiff?$/i, '') + ' · ' + v.page + '.tif'
  if (pages.length === 1) return onOpen(openDocument(bytes), file.name)
  pages[0].selected = true
  let active, doc, selection
  function read(p) {
    if (p !== active) {
      const next = openDocument(bytes, { page: p.page })
      active = p
      doc = next
    }
    return doc
  }
  showDialog(
    '打开 TIFF 页面',
    `<div class="profileSplit tiffLayout">
   <section class="proofSample"><div class="proofImage"><canvas></canvas></div><span class="note" data-page-info></span></section>
   <section class="proofFields">${film(pages, false)}<div class="note">选择页码预览，勾选多页可分别打开。${place ? '置入时只能选一页。' : '编辑另存时只写入所选页。'}</div></section>
 </div>`,
    place ? '置入页面' : '打开所选页面',
    () => {
      const list = selection()
      check(list.length && (!place || list.length === 1), place ? '请选择一页' : '至少选择一页')
      check(
        list.reduce(
          (n, p) => n + p.width * p.height * Math.max(4, p.channels) * Math.max(1, p.bits / 8),
          0,
        ) <=
          320 * 1024 * 1024,
        '请分批打开这些页面',
      )
      const docs = list.map((p) => [read(p), label(p)])
      for (const pair of docs) onOpen(...pair)
    },
    (el) => {
      selection = bindFilm(el, pages, (p) => {
        const d = read(p)
        preview(d, el.querySelector('canvas'))
        el.querySelector('[data-page-info]').textContent =
          d.mode + ' / ' + d.depth + ' 位 · 第 ' + p.page + ' 页 · ' + d.resolution + ' ppi'
      })
    },
  )
  return new Promise((resolve) => onDialogClose($('#modal form'), resolve))
}

export function tiffPanel({
  tab,
  tabs,
  book = false,
  saveAs = false,
  appearance = false,
  asProtected,
  working: projectSave = false,
  workingPsb,
  save,
  download,
  validate,
  done,
  asPdf,
  asEps,
}) {
  const doc = tab.doc,
    original = nativeTiff(doc)
  check(!appearance || canSaveAppearance(doc), '请先打开图层完整的 RGB、灰度、CMYK 或 Lab 文档')
  const risks = riskSummary(photoshopRisks(doc))
  const entries = tabs.map((t) => ({
    tab: t,
    doc: t.doc,
    name: t.name,
    width: t.doc.width,
    height: t.doc.height,
    bits: t.doc.depth,
    layered: !t.doc.fixedChannels,
    selected: !t.nested,
  }))
  const ps = doc.psb ? 'PSB' : 'PSD'
  const alternate = doc.psb ? 'PSD' : 'PSB'
  const formats = {
    ...(saveAs
      ? {
          ps: ps + ' · 分层文档',
          alternate: alternate + (doc.psb ? ' · 分层文档' : ' · 大型文档'),
          pdf: 'Photoshop PDF…',
          eps: 'Photoshop EPS / DCS…',
        }
      : {}),
    tif: 'TIFF · 另存图像',
  }
  if (original && !book) formats.raw = 'TIFF · 原文件全部页面'
  const initial = saveAs
    ? workingPsb != null && workingPsb !== !!doc.psb ? 'alternate' : 'ps'
    : original && !book ? 'raw' : 'tif'
  const html = `<div class="profileSplit tiffLayout">
  <section class="proofSample">
    <div class="proofImage"><canvas></canvas></div>
    <span class="note" data-page-info></span>
    ${book ? film(entries, true) : ''}
  </section>
  <section class="proofFields">
   ${book ? '<strong>每个标签页存为一页</strong>' : choose('格式', 'format', formats, initial)}
   ${saveAs && !book && canSaveAppearance(doc)
     ? '<label data-flat-psd><input type="checkbox" name="appearance" ' + (appearance ? 'checked' : '') + '> 外观副本 · 仅合并可见图层</label>'
     : ''}
   ${saveAs && !book && doc.depth === 16 && !doc.fixedChannels
     ? '<label data-ps16><input type="checkbox" name="photoshop16"> 对齐 Photoshop 的 16 位色阶</label>'
     : ''}
   ${saveAs && !book ? inkOption(doc) : ''}
   <fieldset data-options class="modeFields">
     ${choose('压缩', 'compression', { zip: 'ZIP', lzw: 'LZW', packbits: 'PackBits', none: '无', jpeg: 'JPEG · 有损' }, 'zip')}
     ${field('JPEG 质量', 'quality', 94, 'number', 'min="1" max="100" step="1"')}
     ${choose('字节顺序', 'byteOrder', { big: '大端 · Macintosh', little: '小端 · IBM PC' }, doc.tiff?.littleEndian ? 'little' : 'big')}
     ${choose('像素顺序', 'layout', { chunky: '交错', planar: '按通道' }, doc.tiff?.planar ? 'planar' : 'chunky')}
     ${choose('存储方式', 'segments', { strip: '条带', 64: '分块 64 px', 128: '分块 128 px', 256: '分块 256 px', 512: '分块 512 px' }, 'strip')}
     ${field('每带行数', 'rows', 128, 'number', 'min="1" max="16384" step="1"')}
     <label><input type="checkbox" name="predictor" checked> 使用差值预测</label>
     <label><input type="checkbox" name="layers" checked> 保存 Photoshop 图层</label>
   </fieldset>
   <div class="warn" data-ps-risks hidden></div>
   ${risks && saveAs && !book && asProtected && canSaveAppearance(doc)
     ? '<button type="button" class="outlined" data-to-protection>改存分层兼容副本…</button>'
     : ''}
   <div class="note" data-summary></div>
   <div class="note" data-save-info role="status"></div>
  </section></div>`
  let form,
    selected,
    working = false
  const controller = new AbortController(),
    signal = controller.signal
  showDialog(
    book ? '导出多页 TIFF' : saveAs ? '另存为' : '存储 TIFF 副本',
    html,
    '存储副本',
    async () => {
      if (working) return false
      const f = form.elements,
        info = form.querySelector('[data-save-info]'),
        ok = form.querySelector('[type=submit]')
      const format = f.format?.value ?? 'tif'
      if (format === 'eps') {
        onDialogClose(form, asEps)
        return
      }
      if (format === 'pdf') {
        onDialogClose(form, asPdf)
        return
      }
      const align = !!f.photoshop16?.checked && ['ps', 'alternate'].includes(format)
      const merged = !!f.appearance?.checked && ['ps', 'alternate'].includes(format)
      const inks = !!f.photoshopInks?.checked && !merged && ['ps', 'alternate'].includes(format)
      const pickProject = projectSave && saveAs && !align && !merged && !inks && ['ps', 'alternate'].includes(format)
      if (format === 'ps' && !align && !merged && !inks && !pickProject) return save(tab, true)
      const list = book ? selected() : [{ tab, doc, name: tab.name }]
      check(list.length > 0, '至少选择一个标签页')
      for (const p of list) {
        check(p.tab.doc === p.doc, '文档状态已变化，重新打开保存面板')
        validate(p.tab)
      }
      working = ok.disabled = true
      const state = tab.states[tab.index]
      try {
        const opts = {
          compression: f.compression.value,
          ...(f.compression.value === 'jpeg' ? { quality: f.quality.valueAsNumber } : {}),
          byteOrder: f.byteOrder.value,
          layout: f.layout.value,
          layers: f.layers.checked,
          predictor: f.predictor.checked,
          ...(f.segments.value === 'strip'
            ? { rowsPerStrip: f.rows.valueAsNumber }
            : { tileSize: +f.segments.value }),
        }
        info.textContent = '正在编码并读回图像与图层…'
        await new Promise((resolve) => setTimeout(resolve, 25))
        if (signal.aborted) return false
        if (pickProject) {
          const saved = await save(tab, false, format === 'alternate' ? !doc.psb : !!doc.psb)
          if (!saved) info.textContent = '已取消，保存位置保持不变。'
          return saved
        }
        const photoshop = format === 'alternate' || align || merged || inks
        const asPsb = format === 'alternate' ? !doc.psb : !!doc.psb
        const exportDoc = withGroupState(doc, tab.closed)
        const result = photoshop ? await makeVersionCopy(exportDoc, signal, asPsb, align, merged, inks) : null
        const bytes =
          photoshop
            ? result.bytes
            : format === 'raw'
              ? original
              : book
                ? (await makeTiffBook(list.map((p) => ({ ...p, doc: withGroupState(p.doc, p.tab.closed) })), signal, opts)).bytes
                : (await makeTiffCopy(exportDoc, signal, opts)).bytes
        if (signal.aborted) return false
        const filename =
          tab.name.replace(/\.[^.]+$/, '') +
          (book ? ' - 多页' : merged ? ' - 外观副本' : inks ? ' - 渐变墨量' : align ? ' - Photoshop 16' : ' - 副本') +
          (photoshop ? (asPsb ? '.psb' : '.psd') : '.tif')
        info.textContent = (bytes.length / 1048576).toFixed(2) + ' MiB · 已校验'
        if (align) info.textContent += ' · 已对齐 ' + result.stats.changedPlanes + ' 个通道'
        if (inks) info.textContent += ' · 已校正 ' + result.photoshopInks.stops + ' 个色标'
        if (!(await download(filename, bytes, photoshop ? 'image/vnd.adobe.photoshop' : 'image/tiff')))
          return false
        // A merged or quantized export never supersedes the working document.
        done(filename, !merged && !align && !inks && !book && !tab.nested && (photoshop || format === 'raw' || opts.layers) ? state : null)
      } finally {
        working = false
        ok.disabled = false
      }
    },
    (el) => {
      form = el
      const f = el.elements,
        q = (s) => el.querySelector(s)
      const show = (p) => {
        preview(p.doc, q('canvas'))
        q('[data-page-info]').textContent = p.name + ' · ' + p.doc.mode + ' / ' + p.doc.depth + ' 位'
      }
      if (book) selected = bindFilm(el, entries, show)
      else show({ doc, name: tab.name })
      const protect = q('[data-to-protection]')
      if (protect) protect.onclick = () => {
        if (working) return
        const asPsb = f.format.value === 'alternate' ? !doc.psb : !!doc.psb
        const align = !!f.photoshop16?.checked
        const inks = !!f.photoshopInks?.checked
        onDialogClose(el, () => asProtected(asPsb, align, inks))
        el.closest('dialog').close()
      }
      let inkPreview = false
      function update() {
        q('[type=submit]').textContent = ['eps', 'pdf'].includes(f.format?.value) ? '继续…' : '存储副本'
        const format = f.format?.value ?? 'tif'
        const native = ['ps', 'alternate'].includes(format)
        if (f.appearance) q('[data-flat-psd]').hidden = !native
        const merged = native && !!f.appearance?.checked
        const inks = native && !merged && !!f.photoshopInks?.checked
        if (f.photoshopInks) q('[data-ink-copy]').hidden = !native || merged
        if (inks !== inkPreview) {
          inkPreview = inks
          try {
            show({ doc: inks ? mapInkCopy(doc).doc : doc, name: tab.name })
          } catch (e) {
            q('[data-page-info]').textContent = e.message
          }
        }
        if (f.appearance) {
          for (const option of f.format.options) {
            if (!['ps', 'alternate'].includes(option.value)) continue
            const label = option.value === 'ps' ? ps : alternate
            option.textContent = merged ? label + ' · 外观副本' : formats[option.value]
          }
        }
        const notice = q('[data-ps-risks]')
        notice.hidden = !risks || merged || !(native || (format === 'tif' && f.layers.checked && !book))
        notice.textContent = risks
        if (protect) protect.hidden = !native || merged
        if (f.photoshop16) q('[data-ps16]').hidden = !['ps', 'alternate'].includes(format)
        q('[data-options]').disabled = q('[data-options]').hidden = format !== 'tif'
        f.rows.closest('label').hidden = f.rows.disabled = f.segments.value !== 'strip'
        const jpeg = f.compression.value === 'jpeg'
        f.quality.closest('label').hidden = f.quality.disabled = !jpeg
        if (jpeg) f.layout.value = 'chunky'
        f.layout.disabled = jpeg
        f.predictor.disabled = !['zip', 'lzw'].includes(f.compression.value)
        q('[data-summary]').textContent =
          format === 'raw'
            ? '原样复制所有页面，保留输入文件的全部字节。'
            : format === 'eps'
              ? '继续选择印刷编码、预览与分色选项。'
              : format === 'pdf'
                ? '继续选择 PDF 图层、颜色与印刷选项。'
                : format === 'alternate'
                  ? '保留图层、位深、通道与嵌入对象，转换为 ' +
                    alternate +
                    ' 副本。当前标签页继续使用 ' +
                    ps +
                    '。'
                  : format === 'ps'
                    ? '按当前文档保存为 ' + ps + ' 副本。'
                    : (doc.tiff?.pages > 1 && !book ? '仅写入当前页。' : '') +
                      (doc.mode === 'Duotone'
                        ? '双色调请用 PSD / PSB，导出分色需要先转为多通道副本。'
                        : doc.mode === 'Multichannel'
                          ? '以 TIFF 自定义油墨版存储。与 Photoshop 接力编辑请选择 PSD / PSB。'
                          : f.layers.checked
                            ? '保留可用的图层、附加通道与图像资源。'
                            : '副本仅写入合成图和附加通道，原稿的图层仍然保留。') +
                      ' 其他应用可能只显示合成图。'
        if (format === 'tif' && jpeg)
          q('[data-summary]').textContent = 'JPEG 对合成页有损压缩。仅用于不透明、无附加通道的 8 位灰度、RGB 或 CMYK。每带行数建议 8 的倍数。' +
            (f.layers.checked ? '保留分层数据。' : '此副本将合并图层。')
        if (merged) {
          q('[type=submit]').textContent = '存储外观副本'
          q('[data-summary]').textContent = '副本只保留合成图、透明度和附加通道，保持 ' +
            doc.mode + ' / ' + doc.depth + ' 位。当前分层文档保持不变，编辑进度请另行保存。'
        } else if (projectSave && saveAs && native && !f.photoshop16?.checked && !inks) {
          q('[type=submit]').textContent = '另存为'
          q('[data-summary]').textContent = '选定新的 ' + (format === 'alternate' ? alternate : ps) +
            ' 工作副本。之后 Ctrl+S 保存到该文件，检测到外部更改时会停止写入。'
        }
        if (merged && f.photoshop16?.checked)
          q('[data-summary]').textContent += ' 副本色阶对齐 Photoshop，通道值最多相差 1。'
        else if (!merged && f.photoshop16 && !q('[data-ps16]').hidden)
          q('[data-summary]').textContent += f.photoshop16.checked
            ? ' 仅交付副本按 32,769 级写入图层、蒙版和合成通道，每个样本最多相差 1。嵌入原件和当前文档不变。'
            : ' 默认保留原始 16 位精度。Photoshop 重存时部分通道值可能相差 1。'
        if (f.photoshopInks && native && !merged)
          q('[data-summary]').textContent += inks
            ? ' 仅校正副本中渐变映射的墨量，按最接近的 0.01% 交给 Photoshop。原稿不变。'
            : ' 保留原始色标。Photoshop 读取部分墨量时会向上取整，多次回存可能累积偏差。'
      }
      el.oninput = update
      onDialogClose(el, () => controller.abort())
      update()
    },
  )
}
