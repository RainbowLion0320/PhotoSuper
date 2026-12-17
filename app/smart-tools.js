import { lightPath, openLightFile } from './light-panel.js'
import { lightMaterial, prepareSmartLayers } from '../core/smart-contents.js'
import { smartLayersDialog } from './smart-layers.js'
import { printFile } from './eps-panel.js'
import { openPdfFile } from './pdf-panel.js'
import { pdfPath } from '../core/pdf-import.js'
import { pdfBoxes } from '../core/pdf-view.js'
import { assetFormat } from '../core/smart.js'
import { rawPanel } from './raw-panel.js'
import { rawSourceAt } from '../core/raw-record.js'
import { originalInfo } from '../core/raw-source.js'
import { isCameraFile } from '../core/raw-options.js'
import { flatten, locate } from '../core/document.js'
import { assetById, extractAsset } from '../core/linked-data.js'
import { extractAdjustmentSource } from '../core/adjustment-source.js'
import { assetName, smartInfo } from '../core/smart.js'
import { stackLabels } from '../core/stack-statistics.js'
import { decodeMaterial, openContents, updateContents, sourceCanvas } from '../core/smart-contents.js'
import { check } from '../core/surface.js'
import { decodeImage } from './demo.js'
import { $, btn, escape, showDialog, choose, toast, warn, displayKey, hintKey } from './ui.js'
import { icon } from './icons.js'
import { freeTransform } from './free-transform.js'

import { isPng } from '../core/png-pixels.js'
import { pngCanvas } from '../core/png-input.js'
import { isJpeg, jpegCanvas } from '../core/jpeg-input.js'
export async function decodeEmbedded(data, format) {
  if (isPng(data)) return pngCanvas(data)
  if (isJpeg(data)) return jpegCanvas(data)
  const url = URL.createObjectURL(
    new Blob([data], { type: 'image/' + ({ jpg: 'jpeg', tif: 'tiff' }[format] || format) }),
  )
  try {
    return await decodeImage(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}
const instances = (t, id) => flatten(t.doc.layers).filter((l) => l.placedLayer?.id === id)
const scopeField = () =>
  choose('替换范围', 'scope', { all: '全部关联实例', instance: '仅此图层，建立独立对象' }, 'all')
export function smartTools(host) {
  const { tabs, apply, active, activate, newTab, changed, showUpper, download, paint, save } = host
  const t = () => host.tab()
  const picker = $('#smartFile')
  let pending
  function owns(tab, doc) {
    check(t() === tab && tab.doc === doc, '文档已切换或编辑，请在目标文档中重新操作')
  }
  function current(id, d) {
    const layer = locate(d, id).l
    check(layer.placedLayer, '请选择智能对象')
    return layer
  }
  function properties(el) {
    const tab = t(),
      l = active()
    const a = smartInfo(tab.doc, l)
    if (!a) return
    const n = instances(tab, a.id).length
    const primary = a.linked ? 'relink' : 'edit'
    el.innerHTML = `<div class="row smartTitle">${icon('Box', 18)}<strong>${escape(a.sourceName || l.name)}</strong><span class="grow"></span>${btn('menu:智能对象', 'Ellipsis', '智能对象菜单')}</div>
    <div class="smartMeta">${a.linked ? '外部链接' : '嵌入对象'}　${a.width || '–'} × ${a.height || '–'} px　${n} 个实例</div>
    ${
      a.comps?.list?.length
        ? `<label class="row instanceComp">图层复合<select id="instanceComp" aria-label="智能对象图层复合">
    <option value="-1">上次存储的文档状态</option>${a.comps.missing ? '<option value="missing" disabled selected>原复合缺失</option>' : ''}
    ${a.comps.list.map((c) => `<option value="${c.id}" ${c.id === a.comps.selected ? 'selected' : ''}>${escape(c.name)}</option>`).join('')}</select></label>`
        : ''
    }
    <div class="row">${btn('smart-' + primary, null, a.linked ? '重新链接' : '编辑内容', a.linked ? '重新链接…' : a.raw?.filename ? '重新显影…' : a.pdf ? '选择页面…' : a.adjustmentSource ? '编辑调整层' : '编辑内容')}${btn('smart-replace', null, '替换内容', '替换内容…')}${btn('smart-transform', 'Scan', '自由变换 ⌘T', '变换')}</div>
    <div class="row">${a.linked ? btn('smart-embed', 'Box', '嵌入原始文件', '嵌入文件…') : btn('smart-extract', 'Download', '导出原始文件', '导出内容…')}${btn('smart-copy', 'Copy', '通过拷贝新建智能对象', '独立副本')}</div>
    ${a.embedded ? `<div class="row">${btn('smart-layers', 'Layers', '转换为图层', '转换为图层…')}${a.adjustmentSource ? btn('smart-adjustmentSource', 'Download', '提取可编辑的内部调整图层', '提取调整源稿…') : ''}</div>` : ''}
    ${a.pdf ? `<div class="smartMeta">PDF　${a.pdf.page} / ${a.pdf.pages} 页 · ${pdfBoxes[a.pdf.box]}</div>${a.embedded && a.pdf.pages === 1 ? btn('smart-pixels', null, '打开单页 Photoshop PDF 的分层源稿', '编辑 PDF 图层…') : ''}` : ''}
    ${a.raw?.filename ? `<div class="smartMeta">RAW　${escape(a.raw.filename)}　${a.raw.masks} 个蒙版</div><div class="row">${btn('smart-pixels', null, '编辑显影后的 PSB', '编辑 PSB…')}${btn('smart-rawSource', 'Download', '提取原始相机文件', '提取原稿…')}</div>` : ''}
    ${a.stack ? `<div class="row">${btn('stackMode', null, '修改堆栈模式', a.stack.error || (a.stack.storage==='photoshop'?'原生堆栈 · ':'堆栈 · ') + stackLabels[a.stack.mode] + '…')}</div>` : ''}
    ${l.previewFromCache ? '<small class="warn">当前预览由缓存变换。重新链接可更新源图。</small>' : ''}
    ${a.filters?.length ? `<div class="smartMeta">智能滤镜 ${a.filterEnabled ? '' : ' · 已停用'}</div>${a.filters.map((f) => `<button data-action="smart-filter:${f.index}">${icon(f.enabled ? 'Eye' : 'EyeOff', 14)}${escape(f.name || f.type)}</button>`).join('')}` : ''}`
    const choice = el.querySelector('#instanceComp')
    if (choice)
      choice.onchange = () => {
        try {
          apply({ op: 'smartComp', id: l.id, compId: +choice.value }, '智能对象图层复合')
        } catch (e) {
          properties(el)
          warn(e)
        }
      }
  }
  async function place(tab, doc, file, action, initial, instance = false) {
    check(file.size > 0 && file.size <= 512 * 1024 * 1024, '文件为空或超过 512 MiB')
    const eps = await printFile(file)
    if (isCameraFile(file.name) && !eps) {
      check(action === 'place', '请先将 RAW 显影为 PSB，再替换内容或建立链接。')
      return rawPanel([file], host, { mode: 'smart' })
    }
    let material
    if (lightPath(file.name)) {
      check(!['link', 'relink'].includes(action), '请将浮点素材保存为 PSB 再建立链接')
      await openLightFile(
        file,
        (d) => {
          material = lightMaterial(d, file.name)
        },
        '置入智能对象',
      )
      if (!material) return
    }
    const loaded =
      material ??
      (pdfPath(file.name) && !eps
        ? await openPdfFile(file, null, true, initial || {})
        : await decodeMaterial(await file.arrayBuffer(), file.name, decodeEmbedded))
    if (!loaded) return
    owns(tab, doc)
    const linked = ['link', 'relink'].includes(action)
    const options = { ...loaded, linked, modified: file.lastModified }
    if (action === 'place' || action === 'link') {
      apply({ op: 'placeSmart', ...options }, linked ? '置入链接对象' : '置入嵌入对象')
      showUpper('properties')
      if (linked) toast('按相对文件名建立链接。请将 PSD 与素材保存在同一文件夹。')
      return
    }
    const id = tab.id,
      l = current(id, doc)
    const count = instances(tab, l.placedLayer.id).length
    const confirm = ({ scope = 'all' } = {}) => {
      owns(tab, doc)
      apply(
        { op: 'replaceSmart', id, ...options, scope },
        linked ? '重新链接文件' : action === 'embed' ? '嵌入文件' : '替换智能对象内容',
      )
      showUpper('properties')
      toast(linked ? '链接使用相对文件名，请将素材放在文稿旁。' : '已更新智能对象，原变换保留。')
    }
    if (instance) return confirm({ scope: 'instance' })
    if (count > 1)
      return showDialog(
        '替换智能对象',
        `<p>${escape(file.name)} 将替换「${escape(l.name)}」的内容。文档中有 ${count} 个实例。</p>` +
          scopeField(),
        '替换',
        confirm,
      )
    confirm()
  }
  picker.oncancel = () => {
    pending = null
    picker.value = ''
  }
  picker.onchange = async () => {
    const file = picker.files[0],
      state = pending
    picker.value = ''
    pending = null
    if (!file || !state) return
    try {
      check(state.tab.id === state.id, '已更换图层，请重新选取文件')
      await place(state.tab, state.doc, file, state.action)
    } catch (e) {
      warn(e)
    }
  }
  async function edit(tab, l, instance = false, pixels = false) {
    const doc = tab.doc,
      p = l.placedLayer,
      file = extractAsset(doc, l)
    const prior = tabs.find(
      (x) => x.nested?.parent === tab && x.nested.file === file && (!instance || x.nested.id === l.id),
    )
    if (prior) return activate(prior)
    if (assetFormat(file) === 'pdf' && !pixels) {
      const { pdf, resolution } = smartInfo(doc, l)
      return place(
        tab,
        doc,
        new File([file.data], assetName(file), { type: 'application/pdf' }),
        'replace',
        { ...pdf, resolution },
        instance,
      )
    }
    const original = originalInfo(file)
    if (!pixels && original?.filename)
      return rawPanel([], host, { mode: 'edit', original: rawSourceAt(doc, l.id), id: l.id, instance })
    if (pixels && assetFormat(file) !== 'pdf') check(original, '请选择包含相机原稿的智能对象')
    const result = await openContents(doc, l, decodeEmbedded)
    owns(tab, doc)
    const child = newTab(result.doc, result.name, undefined, '打开智能对象内容')
    child.nested = { parent: tab, file, smartId: p.id, id: l.id, instance }
    host.headers()
    toast(
      (result.protectedAdjustments
        ? '已打开调整源稿，更新时会重建各复合的预览。'
        : result.doc.stackEdit
          ? '已打开堆栈中的源图层。保存时按当前模式重新计算。'
          : result.doc.eps
            ? '修改 EPS 后将改用分层 PSD，保留原件请先提取源文件。'
            : result.layered
              ? ''
              : '修改位图后将嵌入分层 PSB。') +
        displayKey('save', hintKey('⌘S')) + ' 更新父文档，' +
        displayKey('saveCopy', hintKey('⇧⌘S')) + ' 另存为文件。',
    )
  }
  function push(child, updated) {
    const state = child.nested
    check(state && tabs.includes(state.parent), '父文档已关闭。使用「另存副本」保留当前修改。')
    const parent = state.parent
    const all = instances(parent, state.smartId)
    const layer = all.find((n) => n.id === state.id) || all[0]
    check(
      layer && assetById(parent.doc, state.smartId) === state.file,
      '父文档的智能对象已替换或删除。请先另存当前副本，两份文档都已保留。',
    )
    if (!changed(child)) return activate(parent)
    const perform = ({ scope = 'all' } = {}) => {
      const op = updateContents(layer.id, child.doc, state.file, scope)
      activate(parent)
      try {
        apply(op, '更新智能对象 · ' + child.name)
      } catch (e) {
        activate(child)
        throw e
      }
      const next = current(layer.id, parent.doc)
      const file = assetById(parent.doc, next.placedLayer.id)
      child.nested = { ...state, id: layer.id, smartId: next.placedLayer.id, file, instance: false }
      child.name = assetName(file)
      child.saved = child.states[child.index]
      host.headers()
      showUpper('properties')
      toast('已更新 ' + (scope === 'all' ? all.length : 1) + ' 个实例。保存父文档可写入文件。')
      updated?.()
    }
    if (all.length > 1 && !state.instance)
      return showDialog(
        '更新父文档',
        `<p>「${escape(parent.name)}」中有 ${all.length} 个实例使用此内容。</p>` + scopeField(),
        '更新',
        perform,
      )
    perform({ scope: state.instance ? 'instance' : 'all' })
  }
  function validateChildren(tab, ids) {
    const pending = tabs.find(
      (x) => x.nested?.parent === tab && (!ids || ids.has(x.nested.smartId)) && changed(x),
    )
    if (pending) {
      activate(pending)
      throw Error('智能对象有尚未写回的改动。请先更新父文档或另存此副本。')
    }
  }
  async function run(action) {
    const tab = t(),
      doc = tab.doc,
      l = active(),
      id = l.id
    if (action === 'saveCopy') return save(tab, true)
    if (action === 'convert' || action === 'full') {
      const rows = flatten(tab.selected.map((id) => locate(doc, id).l))
      validateChildren(tab, new Set(rows.flatMap((row) => row.placedLayer ? [row.placedLayer.id] : [])))
      const bounds = action === 'full' ? 'canvas' : 'layers'
      const title = action === 'full' ? '按完整画布转换为智能对象' : '转换为智能对象'
      apply({ op: 'convertSmart', ids: tab.selected, bounds }, title)
      showUpper('properties')
      return
    }
    if (['place', 'link', 'replace', 'relink', 'embed'].includes(action)) {
      if (action !== 'place' && action !== 'link') current(id, doc)
      picker.value = ''
      pending = { action, tab, id, doc }
      return picker.click()
    }
    if (action === 'parent') return activate(tab.nested.parent)
    if (action === 'push') {
      validateChildren(tab)
      return push(tab)
    }
    current(id, doc)
    if (action === 'comp') {
      showUpper('properties')
      check($('#instanceComp'), '该实例没有可选择的嵌入图层复合')
      $('#instanceComp').focus()
      return
    }
    if (action === 'pixels') return edit(tab, l, false, true)
    if (action === 'rawSource') {
      const source = rawSourceAt(doc, id)
      return download(source.filename, source.bytes, 'application/octet-stream')
    }
    if (action === 'edit' || action === 'editOne') return edit(tab, l, action === 'editOne')
    if (action === 'copy') {
      apply({ op: 'duplicate', id, independent: true }, '通过拷贝新建智能对象')
      return showUpper('properties')
    }
    if (action === 'layers') {
      validateChildren(tab, new Set([l.placedLayer.id]))
      await prepareSmartLayers(doc, l, decodeEmbedded)
      owns(tab, doc)
      return smartLayersDialog(doc, l, (prepared) => {
        owns(tab, doc)
        apply(prepared.steps, '转换为图层', null, prepared)
        showUpper('properties')
      })
    }
    if (action === 'raster') return apply({ op: 'rasterSmart', id }, '栅格化智能对象')
    if (action === 'adjustmentSource') {
      const { data, format } = extractAdjustmentSource(extractAsset(doc, l))
      const name = tab.name.replace(/\.[^.]*$/, '') + ' - 调整源稿.' + format
      if (await download(name, data, 'image/vnd.adobe.photoshop')) toast('已提取调整源稿，请用 PhotoSuper 继续编辑')
      return
    }
    if (action === 'extract') {
      const f = extractAsset(doc, l)
      if (await download(assetName(f), f.data, 'application/octet-stream')) toast('已导出原始嵌入文件')
      return
    }
    if (action === 'transform') {
      const canvas = await sourceCanvas(doc, l, decodeEmbedded, true)
      owns(tab, doc)
      return freeTransform({
        tab,
        layer: l,
        paint,
        apply,
        canvas,
        paper: host.paper,
        viewport: host.viewport,
      })
    }
    if (action.startsWith('filter:')) return host.filter(+action.slice(7))
    throw Error('无法识别此操作')
  }
  return { run, properties, push, validateChildren, place }
}
