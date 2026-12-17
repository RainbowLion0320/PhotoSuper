import { inkProof, inkReport, inkPreview } from '../core/print-proof.js'
import { $, choose, escape, field, showDialog, onDialogClose } from './ui.js'
import { preview } from './page-film.js'
import { check } from '../core/surface.js'
import { openDocument } from '../core/document.js'
import { epsDirectory, originalEps, isEpsArchive } from '../core/eps-read.js'
import { epsPath, isEps } from '../core/eps-bytes.js'
import { makeEpsCopy } from './background-save.js'

export async function printFile(file) {
  if (!file) return false
  if (/\.(dcs|ai)$/i.test(file.name)) return isEps(new Uint8Array(await file.slice(0, 180).arrayBuffer()))
  return epsPath(file.name) || /\.zip$/i.test(file.name)
}
export async function openEpsFile(file, onOpen) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isEpsArchive(bytes)) return onOpen(openDocument(bytes), file.name)
  const info = epsDirectory(bytes)
  if (info.image || info.plates.length || !(info.tiff || info.preview))
    return onOpen(openDocument(bytes), file.name)
  const doc = openDocument(bytes, { epsPreview: true })
  showDialog(
    '打开 EPS 预览',
    `<div class="profileSplit"><section class="proofSample"><div class="proofImage"><canvas></canvas></div></section><section class="proofFields">
 <strong>仅有 ${doc.width} × ${doc.height} 的 ${doc.eps.preview.toUpperCase()} 预览</strong>
 <p>原稿没有可直接读取的 Photoshop 图像数据。打开预览会新建低分辨率文档，无法还原矢量或印刷细节。</p><p>高质量置入可改用 PDF 文件。</p></section></div>`,
    '仅打开预览',
    () => onOpen(doc, file.name.replace(/\.[^.]+$/, '') + ' - 预览.psd'),
    (form) => preview(doc, form.querySelector('canvas')),
  )
  return new Promise((resolve) => onDialogClose($('#modal form'), resolve))
}
const process = ['青', '洋红', '黄', '黑']
export function epsPanel({ tab, validate, download, done }) {
  const doc = tab.doc,
    original = originalEps(doc),
    plates = doc.plates || [],
    spots = plates.filter((p) => p.kind === 'spot')
  const formats = {
    ...(original ? { original: '原文件 · 保留所有字节' } : {}),
    eps: 'Photoshop EPS',
    dcs2: 'DCS 2.0 · 单文件',
    dcs2files: 'DCS 2.0 · 分文件 ZIP',
    dcs1: 'DCS 1.0 · CMYK 分文件 ZIP',
  }
  const initial = original
    ? 'original'
    : spots.length || ['Duotone', 'Multichannel'].includes(doc.mode)
      ? 'dcs2'
      : 'eps'
  const body = `<div class="profileSplit tiffLayout epsPanel">
   <section class="proofSample"><div class="proofImage"><canvas></canvas></div>
    <span class="note">${doc.width} × ${doc.height} px · ${doc.mode} / ${doc.depth} 位</span>
    <div class="note" data-plates></div>
    <button type="button" class="epsCheck" data-proof-check>预检成稿与色版</button>
    <div data-proof-view hidden>
     <div class="epsInks" data-proof-inks></div>
     <label class="epsLimit" hidden>总墨量上限 <input type="range" min="0" max="400" value="300" name="inkLimit"><output>300%</output></label>
     <div data-proof-info class="note" aria-live="polite"></div>
    </div>
   </section>
   <section class="proofFields">
    ${choose('文件格式', 'format', formats, initial)}
    <fieldset data-options class="modeFields">
     ${choose('预览', 'preview', { none: '无', tiff: 'TIFF 彩色 · 8 位/通道', epsi: 'EPSI 灰度 · 8 位' }, doc.eps?.preview === 'epsi' ? 'epsi' : 'tiff')}
     ${choose('编码', 'encoding', { binary: '二进制', hex: 'ASCII · 十六进制', ascii85: 'ASCII85', jpeg: 'JPEG · 灰度、RGB、CMYK 有损' }, doc.eps?.encoding || 'binary')}
     ${field('JPEG 品质', 'quality', 92, 'number', 'min="1" max="100"')}
     ${field('分辨率 ppi', 'resolution', doc.resolution || 72, 'number', 'min="1" max="32000" step="any"')}
     ${doc.clippingPath ? '<label><input type="checkbox" name="clip" checked>应用剪贴路径</label>' : ''}
     <label><input type="checkbox" name="profile" checked>嵌入现有 ICC 配置</label>
     <label><input type="checkbox" name="includeChannels">把其他通道也制成印版（可能含选区）</label>
     <label><input type="checkbox" name="metadata">保留文件信息（可能含 GPS）</label>
     <label><input type="checkbox" name="convert"><span data-conversion></span></label>
    </fieldset>
    <div class="note" data-summary></div>
    <div class="note" data-save-info role="status" aria-live="polite"></div>
   </section>
 </div>`
  let form,
    copy,
    working = false
  const controller = new AbortController(),
    signal = controller.signal
  const q = (s) => form.querySelector(s)
  const output = () => {
    const f = form.elements,
      format = f.format.value
    if (format === 'original') return { original: true }
    return {
      format,
      preview: f.preview.value,
      encoding: f.encoding.value,
      ...(f.encoding.value === 'jpeg' ? { quality: f.quality.valueAsNumber } : {}),
      includeChannels: !f.includeChannels.disabled && f.includeChannels.checked,
      resolution: f.resolution.valueAsNumber,
      profile: f.profile.checked,
      metadata: f.metadata.checked,
      clip: !!f.clip?.checked,
      convert: f.convert.checked,
    }
  }
  showDialog(
    '存储 EPS / DCS 副本',
    body,
    '存储副本',
    async () => {
      if (working) return false
      check(tab.doc === doc, '文档已变更，请重新打开保存面板')
      validate(tab)
      const info = q('[data-save-info]'),
        ok = q('[type=submit]'),
        o = output()
      const archive = o.original ? doc.eps.archive : ['dcs1', 'dcs2files'].includes(o.format)
      const target =
        tab.name.replace(/\.[^.]+$/, '') +
        (o.original ? ' - 原样副本' : o.format === 'eps' ? ' - 印刷' : ' - 分色') +
        (archive ? '.zip' : '.eps')
      try {
        working = ok.disabled = true
        info.textContent = o.original ? '正在复制原版…' : '正在编码并逐张核对色版…'
        const { bytes, report } =
          copy || (o.original ? { bytes: original } : await makeEpsCopy(doc, signal, o))
        if (signal.aborted) return false
        info.textContent =
          (bytes.length / 1048576).toFixed(2) +
          ' MiB' +
          (report?.verified ? ' · 已读回 ' + report.verified + ' 个通道' : '')
        if (!(await download(target, bytes, archive ? 'application/zip' : 'application/postscript')))
          return false
        done(target, null)
      } finally {
        working = ok.disabled = false
      }
    },
    (el) => {
      form = el
      preview(doc, q('canvas'))
      const f = el.elements
      const swatches = q('[data-proof-inks]'),
        button = q('[data-proof-check]'),
        views = q('[data-proof-view]')
      const status = q('[data-save-info]')
      let current = 'composite'
      function show(which) {
        if (!copy) return
        current = which
        const proof = copy.proof,
          limit = +f.inkLimit.value
        const { process: total, inks } = inkReport(proof, limit)
        inkPreview(proof, which, limit, q('canvas'))
        q('.epsLimit').hidden = which !== 'total'
        q('.epsLimit output').textContent = limit + '%'
        for (const b of swatches.children) b.setAttribute('aria-pressed', String(b.dataset.ink === which))
        const one = inks[which]
        q('[data-proof-info]').textContent =
          which === 'total'
            ? `CMYK 峰值 ${total.peak}%（${total.x}, ${total.y}）· 红色标识超限像素 ${total.over.toLocaleString()} 个，约 ${total.percent}%。不计专色。`
            : one
              ? `${one.name} · 平均覆盖 ${one.mean}% · 范围 ${one.min}% – ${one.max}%`
              : '副本读回 · ' +
                proof.mode +
                ' / ' +
                (copy.report?.depth || doc.depth) +
                ' 位' +
                (proof.plates.length ? ' · 印版可单独查看' : '') +
                (output().clip ? ' · 剪贴前' : '')
      }
      const clear = () => {
        if (copy) preview(doc, q('canvas'))
        copy = null
        status.textContent = ''
        button.hidden = false
        views.hidden = true
      }
      button.onclick = async () => {
        if (!el.reportValidity() || working) return
        status.textContent = '正在检查输出画面和色版…'
        working = true
        const o = output(),
          summary = JSON.stringify(o)
        update()
        try {
          validate(tab)
          const next = o.original
            ? { bytes: original, proof: inkProof(doc) }
            : await makeEpsCopy(doc, signal, o, true)
          if (signal.aborted || summary !== JSON.stringify(output())) return
          copy = next
          const tile = (key, label, color = '') =>
            `<button type="button" data-ink="${key}">${color ? ' <i style="background:' + color + '"></i>' : ''}${escape(label)}</button>`
          const { plates, tac } = copy.proof
          swatches.innerHTML =
            tile('composite', '合成') +
            plates.map((p, i) => tile(i, p.primary ? process[i] : p.name, p.color)).join('') +
            (tac ? tile('total', '总墨量') : '')
          for (const b of swatches.children) b.onclick = () => show(b.dataset.ink)
          button.hidden = true
          views.hidden = false
          show('composite')
          status.textContent =
            '已预检 · ' +
            (copy.bytes.length / 1048576).toFixed(2) +
            ' MiB' +
            (copy.report?.verified ? ' · 核对 ' + copy.report.verified + ' 个通道' : '')
        } catch (e) {
          clear()
          if (!signal.aborted) q('#formerror').textContent = e.message
        } finally {
          working = false
          update()
        }
      }
      function update() {
        const format = f.format.value,
          raw = format === 'original',
          dcs = !raw && format !== 'eps'
        q('[data-options]').disabled = q('[data-options]').hidden = raw
        f.encoding.querySelector('option[value=jpeg]').disabled = dcs
        if (dcs && f.encoding.value === 'jpeg') f.encoding.value = 'binary'
        const jpg = f.encoding.value === 'jpeg',
          multi = ['Duotone', 'Multichannel'].includes(doc.mode)
        f.quality.closest('label').hidden = f.quality.disabled = !jpg
        const mode = dcs
          ? multi
            ? 'Multichannel'
            : 'CMYK'
          : (jpg && !['Grayscale', 'CMYK', 'RGB'].includes(doc.mode)) || multi || doc.mode === 'Indexed'
            ? 'RGB'
            : doc.mode
        const changes = mode !== doc.mode || doc.depth > 8
        f.convert.closest('label').hidden = f.convert.disabled = !changes
        if (!changes) f.convert.checked = false
        q('[data-conversion]').textContent = '允许副本转为 ' + mode + ' / 8 位'
        f.includeChannels.closest('label').hidden = f.includeChannels.disabled =
          !['dcs2', 'dcs2files'].includes(format) || spots.length === plates.length
        const all = !f.includeChannels.disabled && f.includeChannels.checked
        const list = raw
          ? doc.eps.plates.map((p) => p.name)
          : dcs
            ? [
                ...(multi ? (doc.duotone?.inks || []).map((p) => p.name) : process),
                ...(all ? plates : spots).map((p) => p.name),
              ]
            : []
        q('[data-plates]').textContent = list.length ? list.length + ' 张色版 · ' + list.join('、') : ''
        const lost = plates.filter((p) => !dcs || (!all && p.kind !== 'spot'))
        const warning =
          dcs && doc.mode === 'Multichannel' && !list.length
            ? '请先指定专色，或明确选择把其他通道也制成印版。'
            : format === 'dcs1' && (multi || spots.length)
              ? 'DCS 1.0 只支持四色，请用 DCS 2.0。'
              : doc.mode === 'Multichannel' && !dcs
                ? '请用 DCS 2.0 保留专色，或先转为 RGB。'
                : ''
        q('[type=submit]').disabled = working || (!raw && (!!warning || (changes && !f.convert.checked)))
        button.disabled = q('[type=submit]').disabled
        q('[data-summary]').textContent = raw
          ? '完整复制输入稿，包括其元数据和 PostScript 指令。'
          : warning ||
            [
              '导出合并副本，透明区域垫白。图层仍保留在当前文档。',
              jpg ? 'JPEG 会损失细节。' : '',
              lost.length ? '不写入 ' + lost.map((p) => p.name).join('、') + '。' : '',
              dcs ? '印刷以独立色版为准，合成预览近似模拟专色。' : '',
            ].join('')
      }
      el.oninput = (e) => {
        if (e.target === f.inkLimit) return show(current)
        clear()
        update()
      }
      onDialogClose(el, () => controller.abort())
      update()
    },
  )
}
