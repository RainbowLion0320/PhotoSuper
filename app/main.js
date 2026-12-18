import {
  labelStripe,
  lockBar,
  alignBar,
  showLocks,
  layerCommand,
  layerBadges,
  dropTarget,
  decorateLabels,
} from './layer-tools.js'
import { lookupPanel } from './lut-panel.js'
import { compatibilityFor, canSaveAppearance } from '../core/adjustment-risk.js'
import { needsPreviewCheck, previewNotice, previewState, rebuildIssue, restorableText } from '../core/preview-source.js'
import { textSaveWarnings } from '../core/text-document.js'
import { exportLookup } from './lut-export.js'
import { lightPath, openLightFile, lightExport } from './light-panel.js'
import { lightOptions, lightScreen } from './light-view.js'
import { photoCanvas } from '../core/photo-sources.js'
import { variablePanel } from './variable-panel.js'
import { combinePanel } from './combine-panel.js'
import { stackPanel } from './stack-panel.js'
import { alignmentPanel } from './align-panel.js'
import { largePanel, largeSavePanel, needsRegion } from './large-panel.js'
import { topRows } from '../core/layer-stack.js'
import { clipboardTools } from './clipboard.js'
import { patternPanel } from './pattern-panel.js'
import { areaTools } from './area-tools.js'
import { patchTools } from './patch-tools.js'
import { contentScalePanel } from './scale-panel.js'
import { repairPanel } from './repair-panel.js'
import { inpaintPanel } from './inpaint.js'
import { paintTools } from './paint-tools.js'
import { editPreview } from './edit-preview.js'
import { expandedLinks } from '../core/layer-options.js'
import { pixelsIn, enclosingBounds } from '../core/geometry-plan.js'
import {
  applyOperation,
  createDocument,
  openDocument,
  saveDocument,
  renderDocument,
  imageDocument,
  locate,
  snapshot,
  flatten,
  typeNames,
  surface,
  blendModes,
} from '../core/document.js'
import { cropWorkspace } from './crop.js'
import { sliceTools } from './slice-tools.js'
import { artboardTools } from './artboard-tools.js'
import { boardOf } from '../core/artboards.js'
import { analysisTools } from './analysis-tools.js'
import { guideTools } from './guides.js'
import { pageCommand } from './page-panel.js'
import { selectionToolsUI } from './selection-tools.js'
import { userMask } from '../core/user-mask.js'
import { filterTools, filterRows } from './filters.js'
import { compPanel } from './comp-panel.js'
import { animatedDocument } from '../core/animation-io.js'
import { timelinePanel } from './timeline-panel.js'
import { smartTools, decodeEmbedded } from './smart-tools.js'
import { vectorTools, shapeTools } from './vector-tools.js'
import {
  channelsPanel,
  channelPreview,
  plateIndex,
  componentIndex,
  inkValue,
  runChannelAction,
} from './channels.js'
import { componentNames } from '../core/channels.js'
import { makeVersionCopy } from './background-save.js'
import { withGroupState } from '../core/document.js'
import { projectFiles } from './project-save.js'
import { tablePanel } from './table-panel.js'
import { isCameraFile } from '../core/raw-options.js'
import { attachRasterInfo, embedRasterInfo } from '../core/info-raster.js'
import { isPng } from '../core/png-pixels.js'
import { pngCanvas } from '../core/png-input.js'
import { isJpeg, jpegCanvas } from '../core/jpeg-input.js'
import { pngOutput } from '../core/png-output.js'
import { jpegOutput } from '../core/jpeg-output.js'
import { infoPanel } from './info-panel.js'
import { rawPanel } from './raw-panel.js'
import { printFile, openEpsFile, epsPanel } from './eps-panel.js'
import { pdfPath } from '../core/pdf-import.js'
import { openPdfFile, pdfPanel } from './pdf-panel.js'
import { openTiffFile, tiffPanel } from './tiff-panel.js'
import { protectionPanel } from './protection-panel.js'
import { modePanel } from './mode-panel.js'
import { profilePanel, profileTitle, proofTag, openProfileOptions } from './profile-panel.js'
import { displayCanvas, sourceProfile } from '../core/color-view.js'
import { rasterOutput, embedProfile, removeProfile } from '../core/color-export.js'
import { recoveryTools } from './recovery.js'
import { proofPanel } from './compare.js'
import { isMigrationArchive } from '../core/migration-archive.js'
import { fileSource } from '../core/large-source.js'
import { projectLibrary } from './project-library.js'
import { recentStore } from './recent-store.js'
import { showRecent } from './recent.js'
import { photoshopPath, photoshopAlias, templatePath, projectName } from '../core/project-path.js'
import { migrationPanel } from './migration.js'
import { linkPanel } from './link-package.js'
import { documentFonts } from './local-fonts.js'
import { check, dimensions } from '../core/raster.js'
import { demo, decodeImage } from './demo.js'
import { actionPanel } from './action-panel.js'
import { showConsole } from './console.js'
import { ink, setColor, showColor, pickColor, swapColors, defaultColors } from './color.js'
import { showPalette } from './palette.js'
import { automaticMethods } from '../core/auto-tone.js'
import { histogramPanel } from './histogram-panel.js'
import { photoPanel } from './photo-panel.js'
import { balancePanel } from './balance-panel.js'
import { adjustmentPanel } from './adjustment-panel.js'
import { styleCommand, styleRows, styleBadge } from './style-command.js'
import { stylesPanel } from './style-editor.js'
import { maskPanel } from './styles-panel.js'
import { typeSearch } from './type-search.js'
import { fontMapPanel } from './font-map.js'
import { openTypePanel } from './type-panel.js'
import { mapPanel } from './map-panel.js'
import { huePanel } from './hue-panel.js'
import { tonePanel } from './tone-panel.js'
import { filterEditor } from './adjust.js'
import { inlineText } from './inline-text.js'
import { textContains } from './type-frame.js'
import { icon } from './icons.js'
import { newDocumentDialog } from './new-document.js'
import {
  $,
  escape,
  btn,
  displayKey,
  hintKey,
  line,
  tools,
  names,
  mount,
  bindToolGroups,
  toast,
  warn,
  popup,
  showDialog,
  onDialogClose,
  field,
  options,
  choose,
} from './ui.js'

import { currentVersion } from './update-feed.js'
import { updateController } from './updates.js'
import { keyboardPreferences } from './shortcut-panel.js'
import { workspaces } from './workspace.js'
import { viewDeck } from './view-deck.js'
import { fitView, zoomView } from './view-layout.js'

mount((key, pane) => {
  if (!tab) return
  if (key === '图层标记') return decorateLabels(tab, pane)
  const disabled = {
    undo: tab.index === 0,
    redo: tab.index === tab.states.length - 1,
    deselect: !tab.selection,
    'sel:reselect': !tab.doc.previousSelection,
  }
  const checked = {
    rulers: !$('#workspace').classList.contains('norulers'),
    grid: $('#grid').style.display === 'block',
    'sel:quickMask': !!tab.quickMask,
  }
  for (const b of pane.querySelectorAll('button[data-action]')) {
    const id = b.dataset.action
    if (Object.hasOwn(disabled, id)) b.disabled = disabled[id]
    if (Object.hasOwn(checked, id)) {
      b.setAttribute('role', 'menuitemcheckbox')
      b.setAttribute('aria-checked', String(checked[id]))
    }
  }
})
const mac = window.photoSuperMac
const desktop = mac || window.photoSuperWindows
const recent = recentStore(desktop)
const projects = projectFiles(window.photoSuperWindows)
const tabs = [],
  viewport = $('#viewport'),
  picture = $('#picture'),
  paper = $('#paper')
let tab,
  tool = 'move',
  autoSelect = true,
  outline = false,
  textSize = 72,
  page = 'layers',
  upper = 'color'
let space = false,
  drag,
  docCounter = 0,
  searchTerm = '',
  searching = false,
  saveBusy = false
const active = () => locate(tab.doc, tab.id).l
const histograms = histogramPanel(() => tab, download)
const clipboard = clipboardTools({ tab: () => tab, page: () => page, apply, newTab, safe, desktop })
const areas = areaTools({
  tab: () => tab,
  tool: () => tool,
  page: () => page,
  ink,
  paper,
  active,
  apply,
  paint,
  context,
  cmd,
  download,
  checkDrag: (a) => drag === a,
})
document.addEventListener('inkchange', () => {
  if (tab) areas.swatch()
})
const patches = patchTools({ tab: () => tab, tool: () => tool, active, picture, apply, context })
const pens = paintTools({
  page: () => page,
  layers,
  tab: () => tab,
  tool: () => tool,
  picture,
  paper,
  viewport,
  apply,
  active,
  ink,
  cmd,
  context,
  setColor,
  download,
  paint,
  checkDrag: (a) => drag === a,
})
const analysis = analysisTools({
  tab: () => tab,
  tool: () => tool,
  cmd,
  apply,
  context,
  viewport,
  paper,
  setColor,
  download,
  safe,
})
const guides = guideTools({ tab: () => tab, tool: () => tool, apply, viewport, paper })
const cuts = sliceTools({
  tab: () => tab,
  tool: () => tool,
  viewport,
  paper,
  guides,
  apply,
  point,
  download,
  cmd,
  context,
})
const boards = artboardTools({
  tab: () => tab,
  tool: () => tool,
  viewport,
  paper,
  guides,
  apply,
  select,
  point,
  download,
  cmd,
  context,
})
const cropper = cropWorkspace({
  tab: () => tab,
  tool: () => tool,
  paper,
  viewport,
  apply,
  context,
  cmd,
  snap: guides.snap,
})
const vectors = vectorTools({
  download,
  tab: () => tab,
  tool: () => tool,
  page: () => page,
  active,
  viewport,
  paper,
  apply,
  paint,
  refresh,
  select,
  context,
  editText,
  ink,
  hit: at,
  setPage: (name) => {
    page = name
    tab.channel = ''
  },
  setTool: (k) => cmd('tool-' + k),
})
const selections = selectionToolsUI({
  tool: () => tool,
  tab: () => tab,
  context,
  active,
  apply,
  point,
  viewport,
  paper,
  cmd,
  brushSize: () => pens.current().size,
  pens,
  ink,
  popup,
  paths: () => {
    page = 'paths'
    layers()
    bounds()
  },
})
const changed = (t) => !!t.large?.pending || t.states[t.index].revision !== t.saved?.revision
const recovery = recoveryTools({ desktop, tab: () => tab, tabs, changed, newTab, download })
const shortName = (name) => name.replace(/\.[^.]+$/, '')
const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
const fx = filterTools({ tab: () => tab, active, apply, layers, select, ink, download })
const cameraHost = { tab: () => tab, apply, newTab, download }
const smart = smartTools({
  tab: () => tab,
  tabs,
  active,
  newTab,
  activate,
  changed,
  apply,
  paint,
  download,
  showUpper,
  headers,
  save,
  viewport,
  paper,
  filter: (index) => fx.run('fx-stack:' + tab.id + ':' + index + ':edit'),
})
const timeline = timelinePanel({ tab: () => tab, apply, paint, picture, download, active, select })
const actions = actionPanel({
  tab: () => tab,
  tabs,
  download,
  commit: (ops, name) => {
    apply(ops, '动作 · ' + name)
    if (ops.some((o) => o.op === 'slice')) cuts.afterBatch()
  },
})
const comps = compPanel({ tab: () => tab, apply, showUpper, download })
const deck = viewDeck({
  tab: () => tab,
  tabs,
  activate,
  place,
  center,
  changed,
  layer: active,
  canSwitch: () => !drag && !selections.handling() && !vectors.handling(),
  channel: () => page === 'channels' && !!tab.channel,
})
const layout = workspaces({
  tabs,
  tab: () => tab,
  page: () => page,
  upper: () => upper,
  download,
  analysis,
  histograms,
  actions,
  trigger: cmd,
  setPanels: (u, p) => {
    showUpper(u)
    page = p
    tab.channel = ''
    refresh()
  },
})
const keySettings = keyboardPreferences({
  mac,
  download,
  active: () => (selections.kind() ? 'selTool:' + selections.kind() : 'tool-' + tool),
  run: (key) => safe(() => cmd(key)),
  refresh: context,
})
const currentTool = () => tools.find((t) => t?.[0] === tool)
function center(t) {
  fitView(t, t.doc, viewport.clientWidth, viewport.clientHeight)
}
function newTab(doc, name, selected, step = '打开文档', unsaved = false) {
  const id = selected ?? doc.layers.at(-1).id
  const first = { doc, id, step, revision: {} }
  const t = {
    doc,
    name,
    id,
    selected: [id],
    get selection() {
      return this.doc.selection
    },
    states: [first],
    index: 0,
    saved: unsaved ? null : first,
    closed: new Set(
      flatten(doc.layers)
        .filter((l) => l.children && l.opened === false)
        .map((l) => l.id),
    ),
  }
  tabs.push(t)
  if (doc.original) documentFonts(doc).catch(() => {})
  center(t)
  activate(t)
  const notice = previewNotice[previewState(doc)]
  if (notice)
    toast(notice + '点右下角「查看图层画面」对比。')
  else if (compatibilityFor(doc).warnings.length)
    toast(doc.compatibility.editable ? '含高级 PSD 数据，点右下角查看兼容性' : '只读预览，点右下角查看详情')
  return t
}
function activate(t, view, replace = false) {
  boards.cancel()
  cuts.cancel()
  selections.cancel()
  deck.changeTab(t, view, replace)
  tab = t
  actions.navigate(t.doc)
  page = layout.forTab(t)
  searching = false
  searchTerm = ''
  drag = null
  if (t.fitting) center(t)
  refresh()
  $('#tabs .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
async function loadDemo() {
  const { doc, title } = await demo()
  newTab(doc, 'Dolomiti.psd', title, '打开示例')
}
function saveRegions(t,after){
  return largeSavePanel(t, {
    download,newTab,headers,tabs,closing:!!after,
    validate: (t) => smart.validateChildren(t),
    done(t, name, state,warning) {
      if (state) t.saved = state
      headers()
      toast((desktop ? '已存储 ' : '已发起下载 · ') + name+(warning?'。缩略图未更新 · '+warning:''))
      if(after)setTimeout(()=>safe(after),0)
    },
  })
}
function closeTab(t = tab, after, updating = false) {
  check(!saveBusy, '正在保存，请等写入完成后关闭文档')
  smart.validateChildren(t)
  const remove = () => {
    if (!tabs.includes(t)) return
    for (const child of tabs) if (child.nested?.parent === t) delete child.nested
    t.large?.file.release?.()
    projects.close(t)
    recovery.close(t)
    pens.forget(t)
    tabs.splice(tabs.indexOf(t), 1)
    const target = deck.closing(t)
    if (!tabs.length)
      newTab(createDocument(1200, 800, '#ffffff'), '未命名-' + ++docCounter + '.psd', null, '新建文档')
    else activate(target ?? (tab === t ? tabs.at(-1) : tab))
    if (after) setTimeout(() => safe(after), 0)
  }
  if (!changed(t)) return remove()
  const target = projects.get(t)
  const kind = (target?.psb ?? t.doc.psb) ? 'PSB' : 'PSD'
  const pending=t.large?.pending
  const action = pending ? '存回大稿…' : t.nested ? '更新父文档并关闭'
    : updating ? target ? '保存并继续' : '保存 ' + kind + ' 副本并继续'
      : target ? '保存并关闭' : '保存 ' + kind + ' 副本并关闭'
  const reason = pending ? '还有 '+t.large.stages.length+' 处暂存修改。单独保存当前区域不会写入整份大稿，关闭会丢弃这次合并。'
    : t.nested ? '先更新父文档才能保留智能对象的内部修改。'
    : updating ? target ? '将修改保存到工作副本。' : '请选择工作副本的保存位置，原稿会保留。'
      : target ? '保存到工作副本后关闭。' : '选择工作副本的保存位置后再关闭。'
  let form, pick = false
  showDialog(
    updating ? '更新前保存作品' : '关闭文档',
    (updating ? '<div class="note">更新会重启 PhotoSuper。取消后会继续编辑，暂不更新。</div>' : '') +
    '<strong>是否保存“' + escape(t.name) + '”的更改？</strong><p>' + reason + '</p>' +
      (compatibilityFor(t.doc).warnings.length ? '<details><summary>兼容性提示</summary>' + report(t.doc) + '</details>' : ''),
    action,
    async () => {
      if (pending) {
        form.closest('dialog').close()
        setTimeout(()=>safe(()=>saveRegions(t,()=>closeTab(t,after,updating))),0)
        return
      }
      if (t.nested) {
        form.closest('dialog').close()
        return safe(() => smart.push(t, remove))
      }
      const buttons = form.querySelectorAll('button')
      buttons.forEach((button) => (button.disabled = true))
      try {
        if (!await save(t, false, pick ? target.psb : undefined) || changed(t)) return false
        // Keep saved tabs open until handoff so a cancelled or failed download leaves them accessible.
        if (updating) setTimeout(() => safe(after), 0)
        else remove()
      } catch (error) {
        if (error.projectChanged) {
          pick = true
          form.querySelector('[type=submit]').textContent = updating ? '另存为并继续' : '另存为并关闭'
        }
        throw error
      } finally {
        buttons.forEach((button) => (button.disabled = false))
      }
    },
    (el) => {
      form = el
      if (updating) {
        form.querySelector('[type=submit]').focus()
        return
      }
      const discard = document.createElement('button')
      discard.type = 'button'
      discard.textContent = '不保存'
      discard.dataset.discard = ''
      discard.style.marginRight = 'auto'
      discard.onclick = () => {
        form.closest('dialog').close()
        remove()
      }
      form.querySelector('.actions').prepend(discard)
      form.querySelector('[type=submit]').focus()
    },
  )
}
function closeAll(targets = [...tabs]) {
  if (document.querySelector('dialog[open]')) return
  const remaining = targets.filter((t) => tabs.includes(t))
  if (!remaining.length) return
  const next = remaining.reverse().find((t) => !tabs.some((child) => child.nested?.parent === t))
  check(next, '请先关闭新打开的智能对象')
  activate(next)
  closeTab(next, () => closeAll(targets))
}
// Never discard a work-in-progress to update. Reuse the normal project,
// nested smart object and large document save paths, including their guards.
const updates = updateController({
  prepare: (download) => safe(() => prepareUpdate(download)),
  ready: () => !saveBusy && !drag && !tabs.some(changed),
})
function prepareUpdate(download) {
  check(!document.querySelector('dialog[open]') && !saveBusy && !drag, '请先完成当前操作再更新')
  const dirty = tabs.filter(changed)
  if (!dirty.length) return download()
  const next = dirty.reverse().find(t => !dirty.some(child => child.nested?.parent === t))
  check(next, '请先保存智能对象的修改')
  activate(next)
  closeTab(next, () => prepareUpdate(download), true)
}
function closeWindow() {
  if (document.querySelector('dialog[open]')) return toast('请先完成或取消当前操作')
  check(!saveBusy, '正在保存，请等写入完成后退出')
  const dirty = tabs.filter(changed)
  if (!dirty.length) return desktop.finishClose()
  // Write nested content back before prompting to save the parent.
  const next = dirty.reverse().find((t) => !dirty.some((child) => child.nested?.parent === t))
  check(next, '无法确认智能对象的更新顺序，请在标签页中逐一保存')
  activate(next)
  closeTab(next, closeWindow)
}
function headers() {
  document.title = tab.name + ' — PhotoSuper'
  const largeSave = $('#saveLarge')
  largeSave.hidden = !tab.large
  if (tab.large) {
    const count = tab.large.pending ? ' · ' + (tab.large.stages.length + 1) + ' 处' : ''
    largeSave.querySelector('span').textContent = '存回大稿' + count
    largeSave.title = '存回原尺寸大文档副本' + count
    largeSave.setAttribute('aria-label', largeSave.title)
  }
  const action = $('#previewAction')
  const state = previewState(tab.doc)
  const copy = state === 'rebuilt' && changed(tab)
  action.hidden = !copy && !needsPreviewCheck(state)
  if (action.hidden) delete action.dataset.action
  else {
    action.dataset.action = copy ? 'saveCopy' : 'rebuildComposite'
    action.innerHTML = copy
      ? icon('Save', 14) + '另存副本'
      : icon('Layers', 14) + (state === 'missing' ? '生成文件预览' : '查看图层画面')
  }
  const button = $('header [data-action=save]')
  const project = projects.get(tab)
  button.querySelector('span').textContent = tab.nested
    ? '更新父文档'
    : project
      ? '保存 ' + (project.psb ? 'PSB' : 'PSD')
    : tab.doc.pdf?.layered
      ? '保存 PDF'
      : tab.doc.tiff
        ? '保存 TIFF'
        : tab.doc.psb
          ? '保存 PSB'
          : '保存 PSD'
  const saveLabel = tab.nested
    ? '更新父文档'
    : project
      ? '保存到 ' + project.name
    : '另存 ' + (tab.doc.pdf?.layered ? 'PDF' : tab.doc.tiff ? 'TIFF' : tab.doc.psb ? 'PSB' : 'PSD') + ' 副本'
  button.title = (saveLabel + ' ' + displayKey('save', hintKey('⌘S'))).trim()
  button.setAttribute('aria-label', button.title)
  $('#tabs').innerHTML = tabs
    .map(
      (t, i) =>
        `<div class="tab ${t === tab ? 'active' : ''}" data-tab="${i}" title="${escape(t.name)}">${t.nested ? icon('Box', 14) : ''}<span>${escape(t.name)}${changed(t) ? ' •' : ''}</span><small>${t.doc.mode}/${t.doc.depth}${t.doc.compatibility.editable ? '' : ' · 只读'}</small>${btn('close-' + i, 'X', '关闭文档', '', 13)}</div>`,
    )
    .join('')
  $('#options [data-action=undo]').disabled = tab.index === 0
  $('#options [data-action=redo]').disabled = tab.index === tab.states.length - 1
  if (desktop) {
    const activeDirty = changed(tab)
    const otherDirty = tabs.reduce((count, t) => count + (t !== tab && changed(t) ? 1 : 0), 0)
    desktop.status(tab.name, activeDirty || otherDirty > 0, activeDirty, otherDirty)
  }
  recovery.sync()
}
// Retain up to 35 states and limit unique raster storage in history. Layers
// without pixel changes share a canvas between successive states.
function boundHistory(states) {
  const seen = new Set()
  let pixels = 0
  for (let i = states.length - 1; i >= 0; i--) {
    for (const s of [states[i].doc.selection, states[i].doc.previousSelection]) {
      if (s?.mask && !seen.has(s.mask)) {
        seen.add(s.mask)
        pixels += s.mask.byteLength / 4
      }
    }
    for (const p of states[i].doc.plates || []) {
      if (p.samples && !seen.has(p.samples)) {
        seen.add(p.samples)
        pixels += p.samples.byteLength / 4
      }
    }
    for (const l of flatten(states[i].doc.layers)) {
      if (l.filterPixels?.samples && !seen.has(l.filterPixels.samples)) {
        seen.add(l.filterPixels.samples)
        pixels += l.filterPixels.samples.byteLength / 4
      }
      for (const c of [l.canvas, l.mask?.canvas, l.realMask?.canvas, l.filterInput?.canvas]) {
        if (!c || seen.has(c)) continue
        seen.add(c)
        pixels += c.width * c.height
      }
    }
    if ((pixels > 80_000_000 && i < states.length - 2) || states.length - i > 35) {
      states.splice(0, i + 1)
      return
    }
  }
}
function apply(ops, step, keep, prepared, stroke) {
  if (prepared)
    check(
      prepared.source === tab.doc && prepared.steps === ops && prepared.results.length === ops.length,
      '原文档或操作已变化，请重新预览',
    )
  const next = prepared?.doc ?? snapshot(tab.doc)
  let id = tab.id
  const results = [],
    session = stroke?.sourceDoc === tab.doc && stroke.opInk === ops ? { strokeFrames: stroke.strokeFrames } : {},
    captured = [],
    recordedResults = []
  for (let op of [].concat(ops)) {
    if (
      next.artboards &&
      op.above == null &&
      !Array.isArray(ops) &&
      ['layer', 'text', 'shape', 'image', 'placeSmart', 'rect', 'ellipse', 'adjustment'].includes(op.op)
    ) {
      const parent = boards.target(op)
      if (parent != null) op = { ...op, above: parent }
    }
    const value = prepared ? prepared.results[results.length] : applyOperation(next, op, session)
    captured.push(op)
    recordedResults.push(op.op === 'slice' ? next.activeSlice : value)
    id = value ?? id
    results.push(id)
  }
  if (ops.op === 'paste' && ops.receipt?.ids) keep = ops.receipt.ids
  if (keep === 'results') keep = results
  if (keep?.length) id = keep.at(-1)
  tab.states[tab.index].selected = tab.selected
  tab.states[tab.index].id = tab.id
  tab.states.splice(tab.index + 1)
  const ephemeral = []
    .concat(ops)
    .every(
      (op) =>
        ['select', 'copy'].includes(op.op) ||
        (op.op === 'colorProfile' && ['working', 'resetWorking'].includes(op.action)) ||
        (op.op === 'targetLayer' && !op.reveal) ||
        (op.op === 'checkpoint' && op.action !== 'restore'),
    )
  tab.states.push({ doc: next, id, step, revision: ephemeral ? tab.states[tab.index].revision : {} })
  boundHistory(tab.states)
  if (tab.historyBrush && !tab.states.includes(tab.historyBrush)) tab.historyBrush = null
  tab.index = tab.states.length - 1
  if (tab.id !== id || !locate(next, id).l.placedLayer?.filter) tab.filterMaskId = null
  if (tab.id !== id || !userMask(locate(next, id).l)) tab.maskId = null
  const resized = tab.doc.width !== next.width || tab.doc.height !== next.height
  if (tab.doc.mode !== next.mode) tab.channel = ''
  actions.capture(tab.doc, next, captured, recordedResults, step)
  tab.doc = next
  if (resized) center(tab)
  tab.id = id
  if (next.artboards) {
    const parent = boardOf(next, id)
    if (parent && parent.id !== id) tab.closed.delete(parent.id)
  }
  if (ephemeral && !captured.some((op) => op.op === 'colorProfile')) {
    headers()
    context()
    bounds()
    if (page === 'history') layers()
    return
  }
  const single = Array.isArray(ops) ? (ops.length === 1 ? ops[0] : null) : ops
  tab.selected =
    keep ||
    (['transform', 'layerOptions', 'reorder', 'align', 'distribute'].includes(single?.op) && single.ids
      ? single.ids
      : [id])
  tab.states[tab.index].selected = tab.selected
  tab.selectionAnchor = id
  if (!searchTerm) searching = false
  refresh(stroke)
}
function go(i) {
  const state = tab.states[i]
  if (!state) return
  boards.cancel()
  cuts.cancel()
  selections.cancel()
  tab.filterMaskId = null
  tab.maskId = null
  if (tab.doc.mode !== state.doc.mode) tab.channel = ''
  const resized = state.doc.width !== tab.doc.width || state.doc.height !== tab.doc.height
  Object.assign(tab, {
    index: i,
    doc: state.doc,
    id: state.id,
    selected: state.selected || [state.id],
    selectionAnchor: state.id,
  })
  actions.navigate(tab.doc)
  if (resized) center(tab)
  refresh()
}
function select(id, extend = false, mask = false) {
  tab.filterMaskId = mask === 'filter' ? id : null
  tab.maskId = mask === true ? id : null
  document
    .querySelectorAll('#rows .filterThumb')
    .forEach((e) =>
      e.classList.toggle(
        'painting',
        e.closest('[data-action]').dataset.action === 'fx-stack:' + tab.filterMaskId + '::mask',
      ),
    )
  if (mask) tool = 'brush'
  const anchor = tab.selectionAnchor ?? tab.id
  if (extend !== 'range' && extend !== true) tab.selectionAnchor = id
  if (Array.isArray(extend)) tab.selected = extend
  else if (extend === 'toggle') {
    const selected = new Set(tab.selected)
    if (selected.has(id) && selected.size > 1) {
      selected.delete(id)
      id = [...selected].at(-1)
    } else selected.add(id)
    tab.selected = [...selected]
    tab.selectionAnchor = id
  } else if (extend) {
    const rows = [...document.querySelectorAll('#rows .layer')].map((r) => +r.dataset.id)
    const a = rows.indexOf(anchor),
      b = rows.indexOf(id)
    tab.selected = a < 0 || b < 0 ? [id] : rows.slice(Math.min(a, b), Math.max(a, b) + 1)
    if (b < a) tab.selected.reverse()
  } else tab.selected = [id]
  tab.id = id
  document
    .querySelectorAll('#rows [data-id]')
    .forEach((el) => el.classList.toggle('active', tab.selected.includes(+el.dataset.id)))
  document
    .querySelectorAll('#rows .mask')
    .forEach((e) => e.classList.toggle('painting', tab.maskId === +e.closest('.layer').dataset.id))
  layerControls(active())
  context()
  bounds()
  if (upper === 'properties') properties()
  histograms.refresh()
  if (tab.doc.videoMode) timeline.refresh()
}
function refresh(stroke) {
  headers()
  context()
  layers()
  paint(tab.doc, stroke?.painting ? stroke : undefined)
  place()
  if (upper === 'properties') properties()
  if (upper === 'comps') comps.panel($('#upper'))
  timeline.refresh()
  const { width, height, mode, depth, compatibility } = tab.doc
  const details = document.createElement('span')
  details.textContent = '   ·   ' + mode + ' / ' + depth + ' 位'
  const dimensionsLabel = $('#dimensions')
  dimensionsLabel.replaceChildren(width + ' × ' + height + ' px', details)
  dimensionsLabel.title = dimensionsLabel.textContent
  const meter = $('#lightMeter')
  meter.hidden = depth !== 32
  if (!meter.hidden)
    meter.textContent =
      tab.lightView?.mode === 'stops'
        ? '伪色'
        : (tab.lightView?.clipping ? '警示 ' : '') + (tab.lightView?.exposure ?? 0).toFixed(2) + ' EV'
  const profile = $('#iccSpace')
  profile.classList.toggle('proofing', !!tab.proof)
  profile.textContent = tab.proofError ? '校样显示失败' : proofTag(tab) || profileTitle(tab.doc)
  profile.title =
    tab.proofError || [profileTitle(tab.doc), proofTag(tab), '自定校样条件…'].filter(Boolean).join('　')
  const status = $('#status')
  const alert = compatibilityFor(tab.doc).warnings.length > 0
  const label = compatibility.editable ? (alert ? '兼容性提示' : 'PSD 兼容性') : '只读预览'
  status.title = label
  status.innerHTML = icon(alert ? 'TriangleAlert' : 'ShieldCheck', 14) + label
  status.classList.toggle('attention', alert)
}
let lastMoveFrame, displayedDoc
function paint(d = tab.doc, gesture) {
  const previous = lastMoveFrame
  lastMoveFrame = null
  histograms.refresh(d)
  const channel = page === 'channels' && tab.channel
  const standard = !channel && !tab.proof && !tab.proofError
  if (gesture?.painting && gesture.sourceDoc !== displayedDoc) gesture = null
  if (gesture?.kind === 'move' && gesture.previousFrame && (!previous || previous !== displayedDoc))
    gesture.previousFrame = undefined
  displayedDoc = standard ? d : null
  // Committing the exact snapshot already on screen must not composite
  // the same frame again. Any intervening paint invalidates this shortcut.
  if (!gesture && previous === d && standard &&
      picture.width === d.width && picture.height === d.height) {
    deck.painted(d)
    return
  }
  if (standard && editPreview(d, picture, gesture)) {
    deck.painted(d)
    return
  }
  const untouched = d.composite && !d.recompose && d.mode==='RGB' && d.depth===8 &&
    d.layers.length===d.baseCount
  let merged = channel ? channelPreview(tab, d) : untouched ? d.composite : renderDocument(d)
  if (!channel)
    try {
      merged = lightScreen(tab, d) ?? displayCanvas(d, merged, tab.proof)
      tab.proofError = null
    } catch (e) {
      if (tab.proofError !== e.message) warn('当前预览未能应用颜色配置。' + e.message)
      tab.proofError = e.message
    }
  if (picture.width !== d.width || picture.height !== d.height) {
    picture.width = d.width
    picture.height = d.height
  }
  const ctx = picture.getContext('2d')
  ctx.clearRect(0, 0, d.width, d.height)
  ctx.drawImage(merged, 0, 0)
  deck.painted(d)
}
function rule(node, length, offset, vertical) {
  if (!length) return
  const scale = devicePixelRatio || 1,
    thickness = 20
  node.width = (vertical ? thickness : length) * scale
  node.height = (vertical ? length : thickness) * scale
  const g = node.getContext('2d')
  g.scale(scale, scale)
  if (vertical) {
    g.translate(thickness, 0)
    g.rotate(Math.PI / 2)
  }
  g.fillStyle = '#27282b'
  g.fillRect(0, 0, length, thickness)
  g.strokeStyle = '#666970'
  g.fillStyle = '#aaaeb6'
  g.font = '10px -apple-system,sans-serif'
  g.lineWidth = 0.8
  const step =
    [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((s) => s * tab.zoom >= 62) || 10000
  const unit = (step * tab.zoom) / 10
  g.beginPath()
  for (let i = Math.floor(-offset / unit); i * unit + offset < length; i++) {
    const x = Math.round(offset + i * unit) + 0.5
    const len = i % 10 === 0 ? 8 : i % 5 === 0 ? 6 : 3
    g.moveTo(x, vertical ? 0 : 20)
    g.lineTo(x, vertical ? len : 20 - len)
    if (i % 10 === 0) g.fillText(String((i / 10) * step), x + 3, vertical ? 16 : 11)
  }
  g.stroke()
}
function box(el, r) {
  el.style.display = r ? 'block' : 'none'
  if (r)
    Object.assign(el.style, {
      left: r.x * tab.zoom + 'px',
      top: r.y * tab.zoom + 'px',
      width: r.width * tab.zoom + 'px',
      height: r.height * tab.zoom + 'px',
    })
}
function bounds(doc = tab.doc) {
  vectors.redraw()
  areas.draw()
  delete $('#selection').dataset.textRect
  box($('#selection'), null)
  selections.draw()
  guides.draw()
  analysis.draw(doc)
  boards.draw(doc)
  cuts.draw(doc)
  cropper.draw()
  pens.draw()
  let rect = null
  if (outline && tool === 'move') {
    const selected = expandedLinks(
      doc,
      tab.selected.map((id) => locate(doc, id).l),
    )
    const b = enclosingBounds(selected.map((l) => pixelsIn(l, doc)))
    if (b) rect = { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top }
  }
  box($('#border'), rect)
}
function place(match = false) {
  const { doc: d, zoom: z } = tab,
    w = d.width * z,
    h = d.height * z
  const x = Math.round((viewport.clientWidth - w) / 2 + tab.dx),
    y = Math.round((viewport.clientHeight - h) / 2 + tab.dy)
  Object.assign(paper.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
  picture.style.imageRendering = z >= 3 ? 'pixelated' : 'auto'
  $('#grid').style.backgroundSize = 64 * z + 'px ' + 64 * z + 'px'
  $('#zoom').textContent = Number((z * 100).toFixed(1)) + '%'
  if (!$('#workspace').classList.contains('norulers')) {
    rule($('#rt'), viewport.clientWidth, x, false)
    rule($('#rl'), viewport.clientHeight, y, true)
  }
  bounds()
  deck.positioned(match === true)
}
function zoomTo(z, clientX, clientY, match = false) {
  const r = viewport.getBoundingClientRect(),
    x = clientX == null ? 0 : clientX - r.left - r.width / 2,
    y = clientY == null ? 0 : clientY - r.top - r.height / 2
  zoomView(tab, z, x, y)
  place(match)
  headers()
}
function context() {
  const [, ico, name] = currentTool()
  const activeName = tool === 'rect' || tool === 'ellipse' ? vectors.presetName() : name
  $('#currentTool').innerHTML = icon(ico, 18) + activeName + '工具'
  let html = ''
  if (tool === 'move')
    html = `<label><input id="auto" type="checkbox" ${autoSelect ? 'checked' : ''}>自动选择</label><select id="autoMode" aria-label="自动选择类型">${options({ layer: '图层', group: '组' }, tab.groupSelect ? 'group' : 'layer')}</select>${line}<label><input id="outline" type="checkbox" ${outline ? 'checked' : ''}>显示图层边界</label>${line}${btn('resizeLayer', 'Scan', '变换所选图层', '变换')}${line}${btn('adjustColors', 'Palette', '分析并调整图像主色', '调整颜色')}${line}${alignBar()}`
  if (pens.enabled()) html = pens.bar()
  if (patches.enabled()) html = patches.bar()
  if (areas.enabled()) html = areas.bar()
  if (tool === 'text')
    html = `<label>字号 <input type="number" id="fontSize" min="0.1" max="4096" step="any" value="${textSize}"> px</label>${line}${btn('editText', 'Type', '编辑选中文字', '字符')}${btn('paragraph', null, '段落属性', '段落')}${btn('typeWarp', null, '文字变形与路径', '变形与路径')}<span class="hint">单击输入文字，拖动绘制段落框</span>`
  if (
    [
      'brush',
      'pencil',
      'mixer',
      'pattern',
      'replaceColor',
      'smudge',
      'backgroundErase',
      'text',
      'fill',
      'gradient',
    ].includes(tool)
  )
    html += `<button data-action="foreColor" title="前景色"><i class="dot" style="background:${ink.fg}"></i>前景色</button>`
  if (selections.isSelecting()) html = selections.toolbar()
  if (cropper.active()) html = cropper.bar()
  if (tool === 'artboard') html = boards.bar()
  if (cuts.active()) html = cuts.bar()
  if (tool === 'zoom' || tool === 'hand')
    html =
      btn('zoomOut', 'ZoomOut', '缩小') +
      btn('zoomIn', 'ZoomIn', '放大') +
      btn('actual', null, '实际大小', '100%') +
      btn('fit', null, '适合窗口', '适合窗口')
  if (analysis.active()) html = analysis.bar()
  if (shapeTools.includes(tool)) html = vectors.bar(tool)
  if (tab.quickMask) html += selections.quickBar()
  if (!tab.quickMask && tab.filterMaskId === tab.id && pens.enabled())
    html +=
      line +
      '<b>滤镜蒙版</b><span class="hint">前景色绘制 · 橡皮擦隐藏</span>' +
      btn('filterMaskInvert', 'Blend', '反相滤镜蒙版') +
      btn('filterMaskAll', 'RotateCcw', '显示全部滤镜效果') +
      btn(
        'filterMaskLink',
        'Box',
        '随智能对象移动蒙版',
        active().placedLayer.filter.maskLinked ? '已链接' : '未链接',
      ) +
      btn('stopMask', null, '返回图层', '返回图层')
  if (!tab.quickMask && tab.maskId === tab.id && pens.enabled())
    html +=
      line +
      '<b>正在编辑蒙版</b><span class="hint">前景色绘制 · 橡皮擦隐藏</span>' +
      btn('stopMask', null, '返回图层', '返回图层')
  if (!tab.quickMask && (tab.selection || selections.isSelecting()))
    html = btn('inpaint', 'Sparkles', '局部重绘与智能消除', '局部重绘', 15, 'class="ip-entry"') + line + html
  const bar = $('#context')
  if (bar.dataset.tool !== tool) bar.scrollLeft = 0
  bar.dataset.tool = tool
  bar.innerHTML = html
  analysis.bind()
  selections.bind()
  bindToolGroups(tool)
  if (tool === 'artboard') boards.bind()
  if (cuts.active()) cuts.bind()
  if (cropper.active()) cropper.bind()
  if (shapeTools.includes(tool)) vectors.bind()
  if ($('#auto')) $('#auto').onchange = (e) => (autoSelect = e.target.checked)
  if ($('#autoMode')) $('#autoMode').onchange = (e) => (tab.groupSelect = e.target.value === 'group')
  if ($('#outline'))
    $('#outline').onchange = (e) => {
      outline = e.target.checked
      bounds()
    }
  if (pens.enabled()) pens.bind()
  if (patches.enabled()) patches.bind()
  if (areas.enabled()) areas.bind()
  pens.draw()
  if ($('#fontSize')) $('#fontSize').onchange = (e) => (textSize = clamp(+e.target.value, 0.1, 4096))
  $('#tools .active')?.classList.remove('active')
  $('#tools [data-action=tool-' + tool + ']').classList.add('active')
  layout.toolChanged()
  viewport.style.cursor =
    space || tool === 'hand'
      ? 'grab'
      : tool === 'zoom'
        ? 'zoom-in'
        : tool === 'text'
          ? 'text'
          : tool === 'move'
            ? 'default'
            : 'crosshair'
}
function layerControls(l) {
  if (!$('#blend')) return
  showLocks(tab)
  const set = (props, step) =>
    apply(
      tab.selected.map((id) => ({ op: 'set', id, ...props })),
      step,
      tab.selected,
    )
  const choices = l.children
    ? { 'pass through': '穿透', ...names }
    : Object.fromEntries(blendModes.map((m) => [m, names[m]]))
  if (!choices[l.blendMode]) choices[l.blendMode] = l.blendMode
  $('#blend').innerHTML = options(choices, l.blendMode)
  $('#opacity').value = Math.round(l.opacity * 100) + '%'
  $('#blend').disabled = l.locked || !tab.doc.compatibility.editable
  $('#opacity').disabled = l.locked || !tab.doc.compatibility.editable
  $('#blend').onchange = (e) => safe(() => set({ blendMode: e.target.value }, '混合模式'))
  $('#fillOpacity').disabled = l.locked || !tab.doc.compatibility.editable
  $('#fillOpacity').onfocus = (e) => e.target.select()
  $('#fillOpacity').onchange = (e) =>
    safe(() => set({ fillOpacity: parseFloat(e.target.value) / 100 }, '图层填充不透明度'))
  $('#opacity').onfocus = (e) => e.target.select()
  $('#opacity').onchange = (e) =>
    safe(() => set({ opacity: parseFloat(e.target.value) / 100 }, '图层不透明度'))
}
function layers() {
  const d = tab.doc,
    l = active(),
    stack = $('#stack'),
    oldScroll = $('#rows')?.scrollTop || 0
  document
    .querySelectorAll('[data-page]')
    .forEach((b) => b.classList.toggle('active', b.dataset.page === page))
  if (page === 'paths') return vectors.panel(stack)
  if (page === 'channels') return channelsPanel(tab, stack, oldScroll)
  if (page === 'history') {
    stack.innerHTML =
      '<div class="historyTools"><button data-action="checkpoint">' +
      icon('Save', 14) +
      '保存版本</button><button data-action="versions">' +
      icon('History', 14) +
      '版本与恢复</button></div><div id="rows">' +
      tab.states
        .map(
          (s, i) =>
            `<div class="hrow ${i === tab.index ? 'active' : i > tab.index ? 'future' : ''}" data-action="state-${i}"><button title="设置为历史记录画笔源" class="historySample" aria-pressed="${s === (tab.historyBrush || tab.states[0])}" data-action="brush:history-${i}">${icon('Brush', 14)}</button>${icon(i === tab.index ? 'Check' : 'History', 15)}${escape(s.step)}</div>`,
        )
        .join('') +
      '</div>'
    $('#rows .active')?.scrollIntoView({ block: 'nearest' })
    return
  }
  const list = []
  function preview(c, kind = '') {
    list.push(c)
    return `<span class="thumb checked ${kind}"><canvas data-thumb="${list.length - 1}" width="76" height="56"></canvas></span>`
  }
  function maskPreview(l) {
    const m = userMask(l)
    if (!m) return ''
    const c = m.canvas || surface(1, 1)
    if (!m.canvas) {
      const g = c.getContext('2d')
      g.fillStyle = m.defaultColor ? '#fff' : '#000'
      g.fillRect(0, 0, 1, 1)
    }
    return preview(c, l.id === tab.maskId ? 'mask painting' : 'mask')
  }
  function rows(ls, level = 0) {
    return ls
      .slice()
      .reverse()
      .map((a) => {
        const folder = a.children,
          closed = tab.closed.has(a.id) && !searchTerm
        const children = folder && !closed ? rows(folder, level + 1) : ''
        if (searchTerm && !children && !a.name.toLowerCase().includes(searchTerm.toLowerCase())) return ''
        const symbol = folder
          ? btn(
              'fold-' + a.id,
              closed ? 'ChevronRight' : 'ChevronDown',
              '展开或收起',
              '',
              14,
              'class="fold"',
            ) + icon(a.artboard ? 'Frame' : closed ? 'FolderClosed' : 'FolderOpen', 19)
          : a.type === 'text'
            ? '<span class="thumb txt">T</span>'
            : a.canvas
              ? preview(a.canvas, a.type === 'smart' ? 'smartThumb' : '')
              : '<span class="thumb">' + icon('SlidersHorizontal') + '</span>'
        const sub =
          a.type === 'smart'
            ? 'Box'
            : a.type === 'vector'
              ? 'PenTool'
              : a.type === 'adjustment'
                ? 'Contrast'
                : ''
        return `<div class="layer ${tab.selected.includes(a.id) ? 'active' : ''} ${a.hidden ? 'muted' : ''}" data-id="${a.id}" data-folder="${!!folder}"${labelStripe(a)} draggable="true" title="${escape(a.name)} · ${typeNames[a.type]} · #${a.id}">
     ${btn('eye-' + a.id, a.hidden ? 'EyeOff' : 'Eye', a.hidden ? '显示图层' : '隐藏图层', '', 16, 'class="eye ' + (a.hidden ? 'off' : '') + '"')}
     <div style="margin-left:${level * 14}px;display:flex;gap:5px;align-items:center">${a.clipping ? '<span class="clip-mark" title="剪贴蒙版">↳</span>' : ''}${symbol}${maskPreview(a)}</div>
     <span class="name">${escape(a.name)}</span>${styleBadge(a, tab)}${layerBadges(a)}${sub ? icon(sub, 14) : ''}</div>${styleRows(a, tab, level)}${filterRows(a, tab.foldedFilters?.has(a.id), level, tab, preview)}${children}`
      })
      .join('')
  }
  stack.innerHTML = `${searching ? '<input id="find" placeholder="搜索图层名称" value="' + escape(searchTerm) + '">' : ''}
 <div class="row" id="layerOpts"><select id="blend" aria-label="混合模式"></select>
 <label>不透明度 <input id="opacity" aria-label="不透明度" value="${Math.round(l.opacity * 100)}%"></label></div>
 <div id="layerFill" class="row">${btn('styles', null, '图层样式', '<i>fx</i>')} ${btn('clipLayer', 'SquareSplitVertical', '创建或释放剪贴蒙版 ⌥⌘G', l.clipping ? '释放剪贴蒙版' : '创建剪贴蒙版', 14, 'aria-pressed="' + !!l.clipping + '"')}<label>填充 <input id="fillOpacity" aria-label="填充不透明度" value="${Math.round((l.fillOpacity ?? 1) * 100)}%"></label></div>
 ${lockBar()}
 <div id="rows">${rows(d.layers) || '<div class="formbody note">未找到图层</div>'}</div>
 <div id="layerActions">${btn('raise', 'ArrowUp', '上移一层')}${btn('lower', 'ArrowDown', '下移一层')}${btn('mask', 'SquareSplitVertical', '从选区建立蒙版')}${btn('curves', 'Contrast', '新建曲线调整图层 ⇧⌘M')}${btn('duplicate', 'Copy', '复制图层 ⌘J')}${btn('group', 'FolderPlus', '编组 ⌘G')}${btn('newLayer', 'SquarePlus', '新建图层 ⇧⌘N')}${btn('delete', 'Trash2', '删除图层')}</div>`
  stack.querySelectorAll('[data-thumb]').forEach((c) => {
    const src = list[c.dataset.thumb],
      k = Math.min(76 / src.width, 56 / src.height)
    c.getContext('2d').drawImage(
      src,
      (76 - src.width * k) / 2,
      (56 - src.height * k) / 2,
      src.width * k,
      src.height * k,
    )
  })
  $('#rows').scrollTop = oldScroll
  if (l.artboard) $('#rows .layer.active')?.scrollIntoView({ block: 'nearest' })
  layerControls(l)
  if ($('#find'))
    $('#find').oninput = (e) => {
      const caret = e.target.selectionStart
      searchTerm = e.target.value
      layers()
      $('#find').focus()
      $('#find').setSelectionRange(caret, caret)
    }
}
function properties() {
  const l = active()
  if (l.placedLayer) return smart.properties($('#upper'))
  $('#upper').innerHTML =
    `<div class="row">${icon(l.type === 'text' ? 'Type' : 'Layers')}<strong>${typeNames[l.type]}图层 · #${l.id}</strong><span class="grow"></span>${btn('rename', null, '重命名', '重命名')}</div>
 <div class="prop">${[
   ['X', l.left],
   ['Y', l.top],
   ['W', l.canvas?.width || 0],
   ['H', l.canvas?.height || 0],
 ]
   .map(([key, n]) => `<label>${key}<input readonly value="${n} px"></label>`)
   .join('')}</div>
 <div class="row">${l.type === 'text' ? btn('editText', 'Type', '编辑文字', '编辑文字') : l.vectorFill ? btn('path-edit', 'PenTool', '形状属性', '形状属性') : l.vectorMask ? btn('path-maskOptions', 'PenTool', '矢量蒙版属性', '矢量蒙版') : l.adjustment ? btn('editAdjustment', 'Contrast', '编辑调整图层', '调整参数') : l.type === 'pixel' ? btn('resizeLayer', 'Scan', '变换', '变换图层') : btn('compatibility', 'Info', '兼容性', '兼容性')}${userMask(l) ? btn('removeMask', null, '移除蒙版', '移除蒙版') : btn('mask', null, '添加蒙版', '添加蒙版')}</div>`
}
function showUpper(key) {
  upper = key
  document
    .querySelectorAll('[data-upper]')
    .forEach((b) => b.classList.toggle('active', b.dataset.upper === key))
  $('#upper').classList.remove('collapsed')
  layout.collapsed()
  if (upper === 'properties') properties()
  else if (upper === 'comps') comps.panel($('#upper'))
  else showColor(upper === 'swatches')
}

function safe(fn) {
  try {
    return Promise.resolve(fn()).catch(warn)
  } catch (e) {
    warn(e)
  }
}
async function openFiles(files, placeImage = false, placeObject = false) {
  const raw = []
  for (const file of files)
    if (isCameraFile(file.name) && !(await printFile(file))) raw.push(file)
    else
      await safe(() => (placeObject ? smart.place(tab, tab.doc, file, 'place') : openFile(file, placeImage)))
  if (raw.length && !placeImage && !placeObject) return safe(() => rawPanel(raw, cameraHost))
  for (const file of raw)
    await safe(() => rawPanel([file], cameraHost, { mode: placeImage ? 'place' : 'smart' }))
}
async function readRecent(file, large = false) {
  const start = tab
  const result = large ? await largePanel(file, { newTab, download, headers }) : await readFile(file)
  if (tab !== start && !file.release) await recent.remember(file)
  return result
}
function openFile(file, placeImage = false) {
  return placeImage ? readFile(file, true) : readRecent(file)
}
async function readFile(file, placeImage = false) {
  if (!placeImage && /\.zip$/i.test(file.name) && await isMigrationArchive(fileSource(file)))
    return projectLibrary({ open: openFile, region: (file) => readRecent(file, true), download, archive: file })
  if (!placeImage && photoshopPath(file.name) && (await needsRegion(file)))
    return largePanel(file, { newTab, download, headers })
  check(file.size <= 512 * 1024 * 1024, '文件超过 512 MiB')
  if (lightPath(file.name)) {
    const target = tab
    return openLightFile(
      file,
      (d, display) => {
        if (placeImage) {
          check(target === tab, '目标文档已切换')
          const canvas = photoCanvas(d, Math.max(8, tab.doc.depth), sourceProfile(tab.doc))
          apply({ op: 'image', canvas, name: shortName(file.name) }, '置入浮点图像')
          return
        }
        const t = newTab(d, file.name, undefined, '导入 ' + d.lightSource.format.toUpperCase(), true)
        if (display) {
          t.lightView = display
          refresh()
        }
      },
      placeImage ? '置入图像' : '打开文档',
    )
  }
  if (await printFile(file))
    return openEpsFile(file, (doc, name) =>
      placeImage
        ? apply(
            { op: 'image', canvas: displayCanvas(doc, renderDocument(doc)), name: shortName(name) },
            '置入 EPS',
          )
        : doc.packageImport
          ? newTab(doc, doc.packageImport.project, undefined, '从素材包打开', !!doc.dirty)
          : newTab(doc, name),
    )
  if (isCameraFile(file.name)) return rawPanel([file], cameraHost, { mode: placeImage ? 'place' : 'open' })
  let doc
  if (pdfPath(file.name))
    return openPdfFile(
      file,
      (doc, name) =>
        placeImage
          ? apply(
              { op: 'image', canvas: displayCanvas(doc, renderDocument(doc)), name: shortName(name) },
              '置入 PDF',
            )
          : newTab(doc, name),
      placeImage,
    )
  if (/\.tiff?$/i.test(file.name)) {
    return openTiffFile(
      file,
      (doc, name) =>
        placeImage
          ? apply(
              { op: 'image', canvas: displayCanvas(doc, renderDocument(doc)), name: shortName(name) },
              '置入 TIFF',
            )
          : newTab(doc, name),
      placeImage,
    )
  }
  if (photoshopPath(file.name)) {
    check(!placeImage, '置入只支持常用图片格式')
    doc = openDocument(new Uint8Array(await file.arrayBuffer()), openProfileOptions())
    if (photoshopAlias(file.name)) {
      const template = templatePath(file.name)
      const name = projectName(file.name, doc.psb)
      const t = newTab(doc, name, undefined, template ? '从模板新建' : '打开旧版 PDD', template)
      t.template = template
      if (template) toast('已从模板新建 · 首次保存将选择新位置，模板保持原样')
      return t
    }
  } else {
    check(
      /\.(png|apng|gif|jpe?g|webp)$/i.test(file.name),
      '仅支持 PSD、PSB、GIF、PNG、动画 PNG、JPEG 和 WebP',
    )
    const original = new Uint8Array(await file.arrayBuffer())
    if (!placeImage && /\.(gif|a?png)$/i.test(file.name)) {
      const animation = await animatedDocument(original, shortName(file.name), decodeEmbedded)
      if (animation) return newTab(attachRasterInfo(animation, original), file.name)
    }
    const url = URL.createObjectURL(file)
    try {
      const canvas = isPng(original) ? pngCanvas(original) : isJpeg(original) ? jpegCanvas(original) : await decodeImage(url)
      if (placeImage) return apply({ op: 'image', canvas, name: shortName(file.name) }, '置入图片')
      doc = attachRasterInfo(imageDocument(canvas, shortName(file.name)), original)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  newTab(doc, file.name)
}
async function download(name, bytes, type) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type })
  if (desktop) return desktop.save(name, blob)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
  return true
}
function report(d) {
  const items = flatten(d.layers),
    counts = {}
  for (const l of items) {
    const label = typeNames[l.type]
    counts[label] = (counts[label] || 0) + 1
  }
  const summary = Object.entries(counts)
    .map(([k, v]) => k + ' ' + v)
    .join(' · ')
  return `<strong>${d.mode} / ${d.depth} 位　${d.width} × ${d.height} px</strong><div>${summary} · 蒙版 ${items.filter((l) => l.mask).length}</div>
 <div>${!d.original ? '新建文档，写入分层 ' + (d.psb ? 'PSB' : 'PSD') + '。' : d.conversion ? '已转换颜色模式或位深，请保留原稿。' : d.eps ? '已读取 ' + d.eps.format + ' 的' + (d.eps.previewOnly ? '预览' : '像素或色版') + '。另存 PSD 会保存当前图层，原文件与印刷指令请单独保留。' : d.pdf?.layered ? '当前图层来自 PDF 第 ' + d.pdf.page + ' / ' + d.pdf.pages + ' 页，另存为 PSD 仅存储这一页。' : d.tiff ? '已读取 TIFF 第 ' + d.tiff.page + ' / ' + d.tiff.pages + ' 页。原稿请保留，另存为 PSD 仅存储本页。' : !d.dirty ? '原样另存。保留输入文件的全部字节。' : '按修改范围更新原稿副本。未修改的图层记录和通道从原文件复制。'}</div>
 ${compatibilityFor(d).warnings.map((s) => '<div class="warn">' + escape(s) + '</div>').join('')}
 <div class="note">${items.some((l) => l.text) ? '文字可能因字体替换或引擎差异而重排。' : ''}颜色预览按 RGB 显示。请保留原稿，在 Photoshop 中检查编辑性与外观。</div>`
}
const saveWarnings = (doc, info = compatibilityFor(doc)) =>
  JSON.stringify(textSaveWarnings(doc, flatten(doc.layers), info.warnings))
function preflightSave(t, asCopy = false) {
  // Ctrl+S on contents updates an embedded source in memory. The parent
  // carries the flattened preview for Photoshop, not a live adjustment.
  if (t.nested && !asCopy) return save(t, false)
  const d = t.doc, info = compatibilityFor(d)
  const warnings = saveWarnings(d, info)
  if ((!info.photoshop && !info.photoshopInks && !(d.dirty || d.conversion)) || warnings === '[]' ||
      (!asCopy && projects.get(t)?.warnings === warnings)) return save(t, asCopy)
  const offer = info.photoshop && canSaveAppearance(d)
  return showDialog('检查 PSD 副本', report(d), offer ? '保存分层稿' : '继续保存', () => save(t, asCopy), (form) => {
    const choices = []
    if (offer) choices.push(
      ['appearanceCopy', 'appearance', '另存外观副本…'],
      ['protectedCopy', 'protection', '分层兼容副本…'],
    )
    if (info.photoshopInks) choices.push(['saveCopy', 'inkCopy', '渐变墨量选项…'])
    for (const [action, dataKey, label] of choices) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.dataset[dataKey] = ''
      button.onclick = () => {
        onDialogClose(form, () => { if (tab === t && t.doc === d) safe(() => cmd(action)) })
        form.closest('dialog').close()
      }
      form.querySelector('.actions').prepend(button)
    }
  })
}
async function save(t, asCopy = false, pickVersion) {
  smart.validateChildren(t)
  if (!asCopy && t.nested && pickVersion == null) return smart.push(t)
  check(!saveBusy, '正在保存另一个文档')
  saveBusy = true
  try {
    const d = t.doc,
      state = t.states[t.index]
    const working = projects.available && !t.nested && !asCopy
    const project = projects.get(t)
    const psb = pickVersion ?? (working ? project?.psb : undefined) ?? !!d.psb
    const pick = pickVersion != null
    const name = working && project && !pick
      ? project.name
      : shortName(t.name) + ((d.original && !t.template) || asCopy || project ? ' - 副本' : '') + (psb ? '.psb' : '.psd')
    const data = d.dirty || d.conversion || !d.original || !!d.psb !== psb
      ? (await makeVersionCopy(withGroupState(d, t.closed), undefined, psb)).bytes
      : saveDocument(d)
    if (!tabs.includes(t)) return false
    const saved = working
      ? await projects.write(t, name, data, psb, pick, () => tabs.includes(t), saveWarnings(d))
      : await download(name, data, 'image/vnd.adobe.photoshop')
    if (saved) {
      if (!t.nested && (!project || working)) {
        t.saved = state
        if (!changed(t) && desktop) recovery.saved(t)
      }
      headers()
      toast(desktop ? '已保存 ' + (working ? t.name : name) : '已发起下载 · ' + name)
    }
    return saved
  } catch (error) {
    if (!error.projectChanged || $('#modal').open || !tabs.includes(t)) throw error
    const project = projects.get(t)
    showDialog(
      '无法更新工作副本',
      '<strong>' + escape(t.name) + '</strong><div class="warn">' + escape(error.message) + '</div>' +
        '<div>当前编辑已保留。另选一个文件名可保留两个版本。</div>',
      '另存为新文件…',
      () => save(t, false, project.psb),
    )
    return false
  } finally {
    saveBusy = false
  }
}
function exportImage() {
  const d = tab.doc
  const spaces = { srgb: '转换至 sRGB 并嵌入配置' }
  const jpegSource = /\.jpe?g$/i.test(tab.name)
  const nativeJpeg = ['RGB', 'Grayscale', 'CMYK'].includes(d.mode) && d.depth !== 32 &&
    !d.profileIssue && !d.duotone
  const hasPaths = d.workPath || d.savedPaths?.length
  if (d.profile?.mode === 'RGB' && d.depth !== 32 && !d.profileIssue)
    spaces.document = '保留 ' + profileTitle(d)
  if (d.mode === 'Grayscale' && d.profile?.mode === 'Grayscale' && d.depth !== 32 && !d.profileIssue)
    spaces.document = '保留 ' + profileTitle(d) + ' · 仅 PNG'
  if (tab.proof) spaces.proof = proofTag(tab) + ' · sRGB'
  spaces.untagged = '原始显示数值 · 不嵌入配置'
  showDialog(
    '导出图像',
    choose('格式', 'format', {
      png: 'PNG  ·  8 位，保留透明度',
      png16: 'PNG  ·  16 位，保留透明度',
      jpg: 'JPEG  ·  白色背景',
      webp: 'WebP',
    }, jpegSource ? 'jpg' : d.depth >= 16 ? 'png16' : 'png') +
      choose('缩放', 'scale', { 1: '100%', 2: '200%', 0.5: '50%', 0.25: '25%' }, '1') +
      choose('色彩空间', 'colorSpace', spaces, 'srgb') +
      choose(
        '文件简介',
        'metadata',
        { none: '不附加文件简介', rights: '仅版权与作者', all: '包含拍摄信息与 GPS' },
        'none',
      ) +
      field('质量 %', 'quality', 94, 'number', 'min="1" max="100"') +
      choose('JPEG 色度', 'sampling', {
        444: '4∶4∶4 · 全分辨率', 422: '4∶2∶2 · 水平减半', 420: '4∶2∶0 · 水平和垂直减半',
      }, '444') +
      choose('JPEG 扫描', 'progressive', { baseline: '基线优化', progressive: '渐进式' }, 'baseline') +
      (hasPaths ? choose('JPEG 路径', 'paths', { none: '不附带', all: '包含工作、保存和剪贴路径' }, 'none') : '') +
      '<div class="note" data-raster-hint></div><div class="note">' +
      (compatibilityFor(d).warnings.length ? '复杂效果以当前预览为准。' : '') +
      '</div>',
    '导出',
    async (v) => {
      const width = Math.max(1, Math.round(d.width * v.scale))
      const height = Math.max(1, Math.round(d.height * v.scale))
      if (v.format === 'png' || v.format === 'png16') {
        const png = pngOutput(d, {
          width, height, depth: v.format === 'png16' ? 16 : 8, metadata: v.metadata,
          ...(v.colorSpace === 'proof' ? { proof: tab.proof } : { colorSpace: v.colorSpace }),
        })
        if (!(await download(shortName(tab.name) + '.png', png.bytes, 'image/png'))) return false
        toast('已导出 ' + width + ' × ' + height + ' px · ' + png.mode + ' / ' + png.depth + ' 位')
        return
      }
      if (v.format === 'jpg') {
        const jpeg = jpegOutput(d, {
          width, height, metadata: v.metadata, quality: Number(v.quality),
          sampling: v.sampling, progressive: v.progressive === 'progressive', paths: v.paths === 'all',
          ...(v.colorSpace === 'proof' ? { proof: tab.proof } : { colorSpace: v.colorSpace }),
        })
        if (!(await download(shortName(tab.name) + '.jpg', jpeg.bytes, 'image/jpeg'))) return false
        toast('已导出 ' + width + ' × ' + height + ' px · ' + jpeg.mode + ' / JPEG')
        return
      }
      const c = surface(width, height)
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      const out = rasterOutput(
        d,
        renderDocument(d),
        v.colorSpace === 'proof' ? { proof: tab.proof } : { colorSpace: v.colorSpace },
      )
      g.drawImage(out.canvas, 0, 0, c.width, c.height)
      const type = 'image/webp'
      const blob = await new Promise((resolve) => c.toBlob(resolve, type, +v.quality / 100))
      check(blob?.type === type, '当前设备无法编码该格式，请选择 PNG 或 JPEG')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const tagged = out.profile ? embedProfile(bytes, out.profile, c.width, c.height) : removeProfile(bytes)
      const image = embedRasterInfo(d, tagged, v.metadata, c.width, c.height, out.profile)
      if (await download(shortName(tab.name) + '.' + v.format, image, type))
        toast('已导出 ' + c.width + ' × ' + c.height + ' px')
      else return false
    },
    (form) => {
      const f = form.elements
      const show = (el, visible) => {
        if (el) el.closest('label').hidden = el.disabled = !visible
      }
      const update = (formatChanged = false) => {
        const jpg = f.format.value === 'jpg'
        const webp = f.format.value === 'webp'
        if (formatChanged) {
          const choices = { ...spaces }
          if (webp && d.mode !== 'RGB') delete choices.document
          if (jpg && nativeJpeg)
            choices.document = '保留原色 · ' + d.mode + (d.profile ? ' · ' + profileTitle(d) : ' · 无配置')
          const prev = f.colorSpace.value
          const prefer = jpg && nativeJpeg && (jpegSource || d.mode !== 'RGB') && prev === 'srgb'
          f.colorSpace.innerHTML = options(choices, prefer ? 'document' : choices[prev] ? prev : 'srgb')
        }
        const native = f.colorSpace.value === 'document'
        const gray = d.mode === 'Grayscale' && (native || f.colorSpace.value === 'untagged')
        const cmyk = native && d.mode === 'CMYK'
        show(f.quality, jpg || webp)
        show(f.sampling, jpg && !cmyk && !gray)
        show(f.progressive, jpg)
        show(f.paths, jpg)
        form.querySelector('[data-raster-hint]').textContent = jpg
          ? (cmyk ? '保留青、洋红、黄、黑四个原色版。' : gray ? '单通道灰度。' : '三通道彩色。') +
            'JPEG 有损压缩，透明区按白纸合成。图层、专色和额外通道请另存 PSD。'
          : webp ? '导出当前可见的合成图像。' : 'PNG 使用无损编码，保留透明度。'
      }
      f.format.onchange = () => update(true)
      f.colorSpace.onchange = () => update()
      update(true)
    },
  )
}
function newDocument() {
  newDocumentDialog('未命名-' + (docCounter + 1), clipboard.current(), (v) => {
    const doc = createDocument(+v.w, +v.h, v.board || v.bg === 'transparent' ? null : v.bg, {
      mode: v.mode,
      depth: +v.depth,
      resolution: +v.resolution,
      psb: v.format === 'PSB',
    })
    const child = doc.layers[0].id
    if (v.board)
      applyOperation(doc, {
        op: 'artboard',
        action: 'fromLayers',
        ids: [child],
        x: 0,
        y: 0,
        width: doc.width,
        height: doc.height,
        background: v.bg === '#ffffff' ? 'white' : v.bg === '#000000' ? 'black' : 'transparent',
      })
    docCounter++
    newTab(doc, v.name.replace(/\.ps[bd]$/i, '') + (doc.psb ? '.psb' : '.psd'), child, '新建文档')
    if (v.board) {
      tab.closed.clear()
      layers()
    }
  })
}
function applyText(o, label) {
  apply(o, label)
  if (o.size || o.fitBox === 'shrink') {
    textSize = active()?.text?.style?.fontSize || o.size || textSize
    if ($('#fontSize')) $('#fontSize').value = textSize
  }
}
function editText(layer, x, y, initial, section) {
  openTypePanel({
    doc: tab.doc,
    layer,
    x: x ?? Math.floor(tab.doc.width * 0.1),
    y: y ?? Math.floor(tab.doc.height * 0.5),
    initial,
    section,
    ink: ink.fg,
    size: textSize,
    paint,
    apply: applyText,
  })
}
function mergedCopy(rect, w, h) {
  const c = surface(w, h)
  c.getContext('2d').drawImage(picture, rect.x, rect.y, rect.width, rect.height, 0, 0, w, h)
  newTab(imageDocument(c, '合成图像'), shortName(tab.name) + ' - 合成副本.psd', null, '复制合成图像')
}
function filter(key) {
  const label = {
    brightness: '亮度',
    contrast: '对比度',
    saturate: '饱和度',
    blur: '高斯模糊',
    grayscale: '去色',
    invert: '反相',
  }[key]
  const id = tab.id
  const action = (value) => apply({ op: 'filter', id, filter: key, value }, label)
  if (['grayscale', 'invert'].includes(key)) return action(1)
  check(active().type === 'pixel', '请选择像素图层')
  filterEditor({ doc: tab.doc, id, label, key, paint, apply })
}
function quickText(layer, x, y, rect) {
  const t = layer?.text
  if (
    t &&
    ((t.shapeType === 'box' && t.boxBounds?.length !== 4) ||
      t.textPath?.data?.type === 2 ||
      t.styleRuns?.length ||
      t.paragraphStyleRuns?.length ||
      t.orientation === 'vertical' ||
      (t.warp?.style && t.warp.style !== 'none') ||
      t.transform?.slice(0, 4).some((v, i) => v !== (i % 3 ? 0 : 1)))
  )
    return editText(layer, x, y)
  inlineText({
    doc: tab.doc,
    layer,
    x,
    y,
    rect,
    zoom: tab.zoom,
    ink: ink.fg,
    size: textSize,
    paper,
    paint,
    apply: applyText,
    advanced: (initial) => editText(layer, x, y, initial),
  })
}
function reveal(id) {
  page = 'layers'
  searchTerm = ''
  searching = false
  layout.reveal('bottom')
  for (const l of flatten(tab.doc.layers)) {
    if (l.children && flatten(l.children).some((a) => a.id === id)) tab.closed.delete(l.id)
  }
  select(id)
  layers()
  $('#rows .active')?.scrollIntoView({ block: 'nearest' })
}
function cmd(key) {
  if (!tab || document.querySelector('dialog[open]')) return
  const { doc: d, id } = tab,
    l = active(),
    whole = { x: 0, y: 0, width: d.width, height: d.height }
  if (
    tab.filterMaskId === id &&
    ['filterMaskInvert', 'filterMaskAll', 'filterMaskLink', 'invert', 'fill', 'clear', 'delete'].includes(key)
  ) {
    if (key === 'filterMaskLink')
      return apply(
        { op: 'smartFilter', id, action: 'stack', maskLinked: !l.placedLayer.filter.maskLinked },
        '链接滤镜蒙版',
      )
    const action =
      key === 'filterMaskAll' ? 'showAll' : ['filterMaskInvert', 'invert'].includes(key) ? 'invert' : 'fill'
    return apply(
      {
        op: 'filterMask',
        action,
        id,
        selection: tab.selection,
        value: key === 'fill' ? inkValue(ink.fg) : 0,
      },
      '编辑滤镜蒙版',
    )
  }
  if (key.startsWith('workspace:')) return layout.command(key.slice(10))
  if (key.startsWith('upper:')) layout.reveal('top')
  if (key.startsWith('page:') || key === 'channels' || key === 'path-show') layout.reveal('bottom')
  if (
    layout.isQuiet() &&
    [
      'histogram',
      'action:togglePanel',
      'analysis:info',
      'analysis:log',
      'analysis:notes',
      'frame:toggle',
    ].includes(key)
  )
    layout.reveal('bottom')
  if (key.startsWith('style:')) return styleCommand(key, { tab, apply, select, paint, download, layers })
  if (key.startsWith('action:')) return actions.run(key.slice(7))
  if (key === 'versions' || key === 'checkpoint') return recovery.open(key === 'checkpoint')
  if (key.startsWith('fx:') || key.startsWith('fx-')) return fx.run(key)
  if (key.startsWith('video:')) return timeline.video(key.slice(6))
  if (key.startsWith('frame:')) return timeline.command(key.slice(6))
  if (key.startsWith('comp:')) return comps.command(key.slice(5))
  if (key.startsWith('upper:')) return showUpper(key.slice(6))
  if (key.startsWith('page:')) {
    page = key.slice(5)
    tab.channel = ''
    return refresh()
  }
  if (
    key === 'eps' ||
    key === 'pdf' ||
    key === 'pdfBook' ||
    key === 'tiff' ||
    key === 'tiffBook' ||
    key === 'appearanceCopy' ||
    key === 'protectedCopy' ||
    (key === 'saveCopy' && compatibilityFor(tab.doc).photoshopInks) ||
    key === 'smart-saveCopy' ||
    (key === 'save' && !projects.get(tab) && (tab.doc.tiff || tab.doc.pdf?.layered) && !tab.nested)
  ) {
    const current = tab
    const panel =
      key === 'eps'
        ? epsPanel
        : key === 'pdf' || key === 'pdfBook' || (key === 'save' && tab.doc.pdf?.layered)
          ? pdfPanel
          : key === 'protectedCopy' ? protectionPanel : tiffPanel
    const options = {
      tab,
      tabs: tabs.slice(),
      book: key === 'tiffBook' || key === 'pdfBook',
      asPdf: () => cmd('pdf'),
      asEps: () => cmd('eps'),
      saveAs: key === 'saveCopy' || key === 'smart-saveCopy' || key === 'appearanceCopy',
      appearance: key === 'appearanceCopy',
      working: key !== 'saveCopy' && projects.available && !tab.nested,
      workingPsb: projects.get(tab)?.psb,
      save,
      download,
      validate: (t) => smart.validateChildren(t),
      done(name, state, summary) {
        if (state && !projects.get(current)) {
          current.saved = state
          if (!changed(current) && desktop) recovery.saved(current)
          headers()
        }
        const savedName = desktop ? '已保存 ' + name : '已发起下载 · ' + name
        toast(summary ? summary + ' · ' + savedName : savedName)
      },
    }
    return panel({
      ...options,
      asProtected: (format, align, inks) => safe(() => {
        check(tab === current, '当前文档已切换，请重新打开保存面板')
        return protectionPanel({ ...options, format, align, inks })
      }),
    })
  }
  if (key === 'lightView') return lightOptions(tab, refresh)
  if (key === 'lutExport') {
    smart.validateChildren(tab)
    return exportLookup(tab, download, (t) => smart.validateChildren(t))
  }
  if (key === 'lightWrite') {
    smart.validateChildren(tab)
    return lightExport(tab, download, (t) => smart.validateChildren(t))
  }
  if (key.startsWith('variables:')) {
    smart.validateChildren(tab)
    return variablePanel(key.slice(10), { tab, apply, download })
  }
  if (key.startsWith('combine:'))
    return combinePanel(key.slice(8), {
      tabs: tabs.slice(),
      tab,
      newTab,
      download,
      validate: (t) => smart.validateChildren(t),
    })
  if (key === 'stackMode') {
    smart.validateChildren(tab)
    return stackPanel(tab, apply, showUpper)
  }
  if (key.startsWith('smart-')) return smart.run(key.slice(6))
  if (key.startsWith('path-')) return vectors.run(key.slice(5))
  if (page === 'paths' && key === 'delete') return vectors.run('remove')
  if (key === 'channels') {
    page = 'channels'
    return refresh()
  }
  if (key.startsWith('channel-')) {
    page = 'channels'
    return runChannelAction(key.slice(8), {
      tab,
      apply,
      refresh,
      showLayers: () => {
        page = 'layers'
        refresh()
      },
    })
  }
  if (page === 'channels' && tab.channel && ['fill', 'clear', 'invert', 'delete'].includes(key)) {
    const index = plateIndex(tab)
    const component = componentIndex(tab)
    if (component >= 0)
      return apply(
        {
          op: 'component',
          id: tab.id,
          index: component,
          action: key === 'invert' ? 'invert' : 'fill',
          value: inkValue(key === 'fill' ? ink.fg : ink.bg),
          selection: tab.selection,
        },
        key === 'invert' ? '分量反相' : '分量填充',
      )
    check(index >= 0, '请先选择可用的颜色分量或通道')
    if (key === 'delete') return cmd('channel-remove')
    if (key === 'invert') return cmd('channel-invert')
    return apply(
      {
        op: 'channel',
        action: 'fill',
        index,
        value: key === 'fill' ? inkValue(ink.fg) : 0,
        selection: tab.selection,
      },
      '通道填充',
    )
  }
  if (key.startsWith('layers:')) return layerCommand(key, { tab, apply, select, paint, refresh })
  if (key.startsWith('menu:')) return popup(key.slice(5), null, innerWidth * 0.45, 72)

  if (key.startsWith('arrange:')) return deck.command(key.slice(8))
  if (key === 'histogram') return histograms.toggle()
  if (key.startsWith('autoTone:')) {
    const method = key.slice(9)
    const name = automaticMethods[method]
    return apply(
      {
        op: 'adjustment',
        kind: method === 'equalize' ? 'curves' : 'levels',
        auto: { method },
        above: l.id,
        name,
      },
      name,
    )
  }
  if (key.startsWith('tone:') || key === 'editAdjustment' || key === 'adjustColors') {
    const edit = key === 'editAdjustment',
      kind = edit ? l.adjustment?.type : key === 'adjustColors' ? 'hue/saturation' : key.slice(5)
    if (kind === 'invert') {
      if (edit) return apply({ op: 'set', id: l.id, visible: !!l.hidden }, '切换反相图层')
      return apply({ op: 'adjustment', above: l.id, kind }, '反相调整图层')
    }
    const props = { doc: d, layer: edit ? l : null, kind, above: edit ? undefined : l.id, paint, apply }
    if (kind === 'hue/saturation')
      return huePanel({ ...props, download, detect: key === 'adjustColors', recording: actions.recording() })
    if (kind === 'gradient map') return mapPanel({ ...props, download, ink, tabs })
    if (kind === 'photo filter') return photoPanel({ ...props, ink })
    if (kind === 'color balance') return balancePanel(props)
    if (kind === 'color lookup') return lookupPanel({ ...props, download })
    return ['curves', 'levels'].includes(kind)
      ? tonePanel({ ...props, download })
      : adjustmentPanel({ ...props, download })
  }
  if (key.startsWith('clip:')) return clipboard.command(key.slice(5))
  if (key.startsWith('pattern:'))
    return patternPanel({
      doc: d,
      layer: l,
      selection: tab.selection,
      action: key.slice(8),
      download,
      apply,
      paint,
    })
  if (key.startsWith('area:')) return areas.command(key.slice(5))
  if (key === 'mode:table') return tablePanel({ tab, apply, download })
  if (key.startsWith('mode:')) return modePanel(key.slice(5), { tab, newTab, apply, download })
  if (key.startsWith('profile:')) return profilePanel(key.slice(8), { tab, newTab, apply, refresh })
  if (key === 'contentScale') return contentScalePanel({ tab, active, apply })
  if (key === 'repair') return repairPanel({ tab, tabs, active, apply })
  if (key === 'inpaint') return inpaintPanel({ tab, tabs, active: l, current:()=>tab, activate, apply, download })
  if (key.startsWith('brush:')) return pens.command(key.slice(6))
  if (key.startsWith('slice:')) return cuts.command(key.slice(6))
  if (key.startsWith('board:')) return boards.command(key.slice(6))
  if (key.startsWith('analysis:')) return analysis.command(key.slice(9))
  if (key.startsWith('guide:')) return guides.command(key.slice(6))
  if (key.startsWith('crop:')) return cropper.command(key.slice(5))
  if (key.startsWith('sel:')) return selections.command(key.slice(4))
  if (key.startsWith('selTool:')) return selections.setKind(key.slice(8))
  if (key.startsWith('selMode:')) return selections.setMode(key.slice(8))
  if (key.startsWith('tool-')) {
    boards.cancel()
    cuts.cancel()
    selections.cancel()
    cropper.invalidate()
    vectors.changeTool(key.slice(5))
    areas.changeTool()
    tool = key.slice(5)
    analysis.changeTool(tool)
    context()
    bounds()
    return
  }
  const [k, arg] = key.split('-')
  if (k === 'eye') {
    const a = locate(d, +arg).l
    return apply({ op: 'set', id: a.id, visible: a.hidden }, a.hidden ? '显示图层' : '隐藏图层', tab.selected)
  }
  if (k === 'close') return closeTab(tabs[+arg])
  if (k === 'fold') {
    const a = +arg
    tab.closed.has(a) ? tab.closed.delete(a) : tab.closed.add(a)
    layers()
    return
  }
  if (k === 'state') return go(+arg)
  const op = (label) => apply({ op: key, id }, label)
  switch (key) {
    case 'new':
      return newDocument()
    case 'fileInfo':
      return infoPanel({ doc: d, name: tab.name, apply, download })
    case 'rawOpen':
      return $('#cameraFiles').click()
    case 'library':
      return projectLibrary({ open: openFile, region: (file) => readRecent(file, true), download })
    case 'recent':
      return showRecent(recent, readRecent)
    case 'largeOpen':
      return desktop ? desktop.open(true) : $('#largeFiles').click()
    case 'largeSave':
      return saveRegions(tab)
    case 'open':
      return desktop ? desktop.open() : $('#files').click()
    case 'demo':
      return loadDemo()
    case 'place':
      return $('#place').click()
    case 'saveCopy':
      return preflightSave(tab, true)
    case 'save':
      if (tab.nested) return save(tab)
      return preflightSave(tab)
    case 'export':
      return exportImage()
    case 'closeTab':
      return closeTab()
    case 'closeAll':
      return closeAll()
    case 'undo':
      return go(tab.index - 1)
    case 'redo':
      return go(tab.index + 1)
    case 'zoomIn':
      return zoomTo(tab.zoom * 1.25)
    case 'zoomOut':
      return zoomTo(tab.zoom / 1.25)
    case 'actual':
      return zoomTo(1)
    case 'fit':
      center(tab)
      return place()
    case 'grid':
      $('#grid').style.display = $('#grid').style.display === 'block' ? 'none' : 'block'
      return
    case 'rulers':
      $('#workspace').classList.toggle('norulers')
      return
    case 'panels':
      return layout.hide(false)
    case 'panelOnly':
      return layout.hide(true)
    case 'upperToggle':
      $('#upper').classList.toggle('collapsed')
      return layout.collapsed()
    case 'foreColor':
      return pickColor(false, d)
    case 'backColor':
      return pickColor(true, d)
    case 'defaultColors':
      return defaultColors()
    case 'swap':
      return swapColors()
    case 'newLayer':
      return apply({ op: 'layer', above: id }, '新建图层')
    case 'duplicateLayer':
    case 'duplicate':
      if (key === 'duplicate' && tab.selection && l.canvas && l.type === 'pixel')
        return selections.command('copy')
      if (tab.selected.length > 1)
        return apply(
          topRows(d, tab.selected).map((r) => ({ op: 'duplicate', id: r.l.id })),
          '复制图层',
          'results',
        )
      return apply({ op: 'duplicate', id }, '复制图层')
    case 'raise':
      return cmd('layers:up')
    case 'lower':
      return cmd('layers:down')
    case 'styles':
      return stylesPanel({ doc: d, layer: l, paint, apply, download })
    case 'maskOptions':
      return maskPanel({ doc: d, layer: l, paint, apply })
    case 'clipLayer':
      return apply(
        { op: 'set', id: active().id, clipping: !active().clipping },
        active().clipping ? '释放剪贴蒙版' : '创建剪贴蒙版',
      )
    case 'group':
      return apply({ op: 'group', ids: tab.selected }, '图层编组')
    case 'delete':
      return apply({ op: 'deleteLayers', ids: tab.selected }, '删除图层')
    case 'rename':
      return showDialog(
        '重命名图层',
        field('名称', 'name', l.name, 'text', 'maxlength="255" autofocus'),
        '确定',
        (v) => apply({ op: 'set', id, name: v.name }, '重命名图层'),
      )
    case 'layerMenu':
      return popup('图层', $('[data-action=layerMenu]'))
    case 'mapFonts':
      return fontMapPanel({ doc: d, paint, apply, selection: tab.selected, download })
    case 'replaceFont':
    case 'replaceText':
      return typeSearch({ doc: d, paint, apply, font: key === 'replaceFont', selection: tab.selected })
    case 'addText':
      return editText()
    case 'editText':
      return editText(l)
    case 'paragraph':
      return editText(l, undefined, undefined, {}, 'paragraph')
    case 'typeWarp':
      return editText(l, undefined, undefined, {}, 'transform')
    case 'autoAlign':
    case 'autoBlend':
      return alignmentPanel(tab, apply, key)
    case 'resizeLayer':
    case 'crop':
    case 'imageSize':
    case 'canvasSize':
    case 'rotateCW':
    case 'rotateCCW':
    case 'rotate180':
    case 'rotateCustom':
    case 'flipCanvasX':
    case 'flipCanvasY':
    case 'trim':
    case 'revealAll':
      return pageCommand({ tab, apply, paint, picture, paper, viewport, ink, smart }, key)
    case 'selectAll':
      return selections.command('all')
    case 'deselect':
      return selections.command('none')
    case 'selectLayer':
      return selections.command('transparency')
    case 'mask':
      check(!userMask(l), '已有蒙版，请先移除现有蒙版')
      return apply({ op: 'maskFromSelection', id }, '添加图层蒙版')
    case 'stopMask':
      return select(tab.id)
    case 'removeMask':
      return op('移除蒙版')
    case 'invertMask':
      return op('反相蒙版')
    case 'fill':
      return areas.command('fore')
    case 'clear':
      if (areas.target() !== 'pixels') return areas.command('clear')
      return apply({ op: key, id, color: ink.fg, selection: tab.selection }, '清除选区')
    case 'search':
      page = 'layers'
      searching = !searching
      searchTerm = ''
      layers()
      $('#find')?.focus()
      return
    case 'flattenCopy':
      return mergedCopy(whole, d.width, d.height)
    case 'blur':
      return fx.run('fx:gaussian blur')
    case 'brightness':
    case 'contrast':
    case 'saturate':
    case 'grayscale':
    case 'invert':
      return filter(key)
    case 'curves':
      return tonePanel({ doc: d, kind: 'curves', paint, apply, download })
    case 'editCurves':
      return tonePanel({ doc: d, kind: 'curves', layer: l, paint, apply, download })
    case 'invertLayer':
      return apply({ op: 'adjustment', kind: 'invert' }, '反相调整图层')
    case 'palette':
      return showPalette({ doc: d, select: reveal, run: (key) => safe(() => cmd(key)) })
    case 'console':
      return showConsole({
        doc: d,
        name: tab.name,
        selected: tab.id,
        saveAction: (ops, name) => actions.fromJSON(ops, name),
        apply: (ops) => {
          apply(ops, 'AI 批量操作')
          if (ops.some((o) => o.op === 'slice')) cuts.afterBatch()
        },
        close: () => {},
      })
    case 'shortcuts':
    case 'editMenus':
      return keySettings.open(key === 'editMenus')
    case 'rebuildComposite': {
      const issue = rebuildIssue(d)
      check(!issue, issue)
      if (!d.original || ((d.rebuiltComposite || (d.recompose === true && previewState(d) !== 'missing')) &&
          !restorableText(d).length))
        return toast('当前画面已按图层显示。')
      return proofPanel({
        doc: d, name: tab.name, tabs, download,
        useLayers: (restoreText) => safe(() => {
          check(tab.doc === d, '文档已变化，请重新对比。')
          apply({ op: 'rebuildComposite', restoreText }, restoreText ? '恢复文字并重建预览' : '按图层重建预览', tab.selected)
          toast('预览已更新。请另存副本以保留原稿。')
        }),
      })
    }
    case 'proof':
      return proofPanel({ doc: d, name: tab.name, tabs, download })
    case 'compatibility':
    case 'migration':
      return migrationPanel({
        doc: d, psb: projects.get(tab)?.psb ?? !!d.psb, name: tab.name,
        picture, profile: profileTitle(d), download,
        run: (action, layerId, entry) => safe(() => {
          check(tab.doc === d, '文档已切换，请重新检查')
          if (action === 'mapFonts')
            return fontMapPanel({ doc: d, paint, apply, selection: tab.selected, download, focus: entry.name })
          if (action === 'replaceFont')
            return typeSearch({ doc: d, paint, apply, font: true, findFont: entry.name })
          if (!['smart-saveCopy', 'proof', 'rebuildComposite', 'linkBatch', 'linkPackage'].includes(action)) reveal(layerId)
          if (action !== 'jump') return cmd(action)
        }),
      })
    case 'linkBatch':
    case 'linkPackage':
      smart.validateChildren(tab)
      return linkPanel({
        tab, current: () => tab, psb: projects.get(tab)?.psb ?? !!d.psb, apply, download,
        initial: key === 'linkBatch' ? 'link' : 'package', validate: (t) => smart.validateChildren(t),
      })
    case 'checkUpdates':
      return updates.show()
    case 'about':
      return showDialog(
        'PhotoSuper　' + currentVersion,
        '<strong>开源分层图像编辑器 · 技术预览版</strong><div>常规编辑与智能消除在本机处理。使用外部 AI 重绘时，会将裁切图、蒙版和描述发送给所选服务。请用副本验证 Photoshop 工作流。</div><div class="note">MIT · ag-psd · PhotoCraft · Lucide · Canvas 2D</div><details><summary>许可与开源组件</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto;user-select:text;font-size:11px">' +
          escape($('#licenses').textContent) +
          '</pre></details>',
      )
  }
}

function point(e) {
  const r = paper.getBoundingClientRect()
  return [Math.round((e.clientX - r.left) / tab.zoom), Math.round((e.clientY - r.top) / tab.zoom)]
}
function at(x, y, list = tab.doc.layers, preferGroup = false, textFrames = false) {
  for (const l of list.slice().reverse()) {
    if (l.hidden || l.outsideClip || !l.opacity) continue
    if (l.artboard) {
      const r = l.artboard.rect
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) continue
    }
    if (l.children) {
      const item = at(x, y, l.children, preferGroup, textFrames)
      if (item) return preferGroup ? l : item
      if (l.artboard) return l
    } else if (textFrames && textContains(l.text, x, y)) return l
    else if (
      l.canvas &&
      x >= l.left &&
      x < l.left + l.canvas.width &&
      y >= l.top &&
      y < l.top + l.canvas.height &&
      l.canvas.getContext('2d').getImageData(x - l.left, y - l.top, 1, 1).data[3] > 16
    )
      return l
  }
}
function start(e) {
  if (!tab || e.button === 2 || drag) return
  const [x, y] = point(e),
    d = tab.doc
  const kind = space || e.button === 1 ? 'hand' : tool
  if (analysis.start(e, kind)) return
  if (kind === 'zoom') return zoomTo(tab.zoom * (e.altKey ? 0.8 : 1.25), e.clientX, e.clientY, e.shiftKey)
  if (kind === 'crop') return cropper.start(e)
  if (kind === 'slice' || kind === 'sliceSelect') return cuts.start(e)
  if (kind === 'artboard' || (kind === 'move' && e.target.closest('[data-board-label]')))
    return boards.start(e)
  if (
    kind !== 'hand' &&
    (x < 0 || x >= d.width || y < 0 || y >= d.height) &&
    !(kind === 'gradient' && areas.hit(x, y))
  )
    return
  if (kind === 'pipette') {
    const p = picture.getContext('2d').getImageData(x, y, 1, 1).data
    return setColor(
      '#' +
        [...p]
          .slice(0, 3)
          .map((v) => v.toString(16).padStart(2, '0'))
          .join(''),
    )
  }
  if (pens.before(e, kind, x, y)) return
  if (selections.start(e, kind, x, y)) return
  const component = page === 'channels' ? componentIndex(tab) : -1
  const alpha = page === 'channels' ? Math.max(component, plateIndex(tab)) : -1
  if (page === 'channels' && tab.channel && !['hand', 'select', 'crop'].includes(kind))
    check(alpha >= 0 && (pens.enabled(kind) || areas.enabled(kind)), '请切回合成通道后使用此工具')
  if (shapeTools.includes(kind)) return vectors.down(e, kind)
  if (kind === 'fill' || kind === 'magicErase') return areas.click(e, kind, x, y)
  if (kind === 'move' && autoSelect !== e.metaKey) {
    const item = at(x, y, d.layers, tab.groupSelect)
    if (item && (!tab.selected.includes(item.id) || tab.selected.length === 1)) select(item.id, e.shiftKey)
  }
  viewport.setPointerCapture(e.pointerId)
  drag = {
    kind,
    pid: e.pointerId,
    x,
    y,
    sx: e.clientX,
    sy: e.clientY,
    newText: kind === 'text' && e.altKey,
    dx: tab.dx,
    dy: tab.dy,
    src: active(),
    sourceDoc: d,
    points: [[x, y]],
    mask: tab.filterMaskId === tab.id ? 'filter' : !!(userMask(active()) && tab.maskId === tab.id),
    alpha,
    component,
  }
  if (kind === 'hand') viewport.style.cursor = 'grabbing'
  if (pens.enabled(kind) || patches.enabled(kind) || kind === 'gradient')
    try {
      if (kind === 'gradient') areas.start(e, drag)
      else if (patches.enabled(kind)) patches.begin(e, drag)
      else pens.begin(e, drag)
    } catch (error) {
      drag = null
      viewport.releasePointerCapture(e.pointerId)
      throw error
    }
}
function moveFrame(a) {
  a.frame = 0
  if (drag !== a || !tab) return
  try {
    check(a.sourceDoc === tab.doc, '文档已变化，已停止移动')
    const d = snapshot(tab.doc)
    const results = a.op.map(op => applyOperation(d, op))
    a.prepared = { source: tab.doc, steps: a.op, doc: d, results }
    paint(d, a)
    if (!(page === 'channels' && tab.channel) && !tab.proof && !tab.proofError) lastMoveFrame = d
    bounds(d)
  } catch (error) {
    drag = null
    guides.stop()
    if (viewport.hasPointerCapture(a.pid)) viewport.releasePointerCapture(a.pid)
    paint()
    bounds()
    warn(error)
  }
}
function move(e) {
  if (!tab) return
  let [x, y] = point(e)
  pens.cursor(e, space)
  if (!drag && analysis.move(e, space)) return
  $('#coords').textContent =
    x >= 0 && y >= 0 && x < tab.doc.width && y < tab.doc.height ? 'X ' + x + '   Y ' + y : ''
  if (!drag && !space && boards.move(e)) return
  if (!drag && !space && cuts.move(e)) return
  if (!drag && !space && cropper.move(e)) return
  if (selections.handling() && selections.move(e)) return
  if (vectors.handling() || (!drag && vectors.editing())) return vectors.move(e)
  if (!drag || drag.pid !== e.pointerId) return
  const a = drag
  if (a.kind === 'hand') {
    tab.dx = a.dx + e.clientX - a.sx
    tab.dy = a.dy + e.clientY - a.sy
    tab.fitting = false
    return place(e.shiftKey)
  }
  if (patches.enabled(a.kind)) return patches.move(e, a, x, y)
  const dx = x - a.x,
    dy = y - a.y
  if (a.kind === 'move') {
    if (!dx && !dy && !a.op) return
    const ids = tab.selected.includes(a.src.id) ? tab.selected : [a.src.id]
    const selected = tab.selection && ids.length === 1 && a.src.type === 'pixel'
    const [tx, ty] = selected ? [dx, dy] : guides.align(ids, dx, dy, e)
    const last = a.op?.[0]
    if (last && last.ids.length === ids.length && last.ids.every((id,i) => id === ids[i]) &&
        last.matrix[4] === tx && last.matrix[5] === ty && last.copy === (selected && e.altKey)) return
    a.op = [
      {
        op: 'transform',
        ids,
        target: selected ? 'selection' : 'layers',
        matrix: [1, 0, 0, 1, tx, ty],
        copy: selected && e.altKey,
      },
    ]
    if (!a.frame) a.frame = requestAnimationFrame(() => moveFrame(a))
  } else if (a.painting) {
    pens.move(e, a)
  } else if (a.kind === 'gradient') {
    areas.move(e, a, x, y)
  } else {
    if (e.shiftKey) {
      const size = Math.max(Math.abs(dx), Math.abs(dy))
      x = a.x + Math.sign(dx || 1) * size
      y = a.y + Math.sign(dy || 1) * size
    }
    x = clamp(x, 0, tab.doc.width)
    y = clamp(y, 0, tab.doc.height)
    const r = {
      x: Math.min(x, a.x),
      y: Math.min(y, a.y),
      width: Math.abs(x - a.x),
      height: Math.abs(y - a.y),
    }
    a.rect = r.width && r.height ? r : null
    if (a.kind === 'text' && a.rect)
      $('#selection').dataset.textRect = r.width + ' × ' + r.height + ' px'
    box($('#selection'), a.rect)
  }
}
function finish(e) {
  if (analysis.finish(e)) return
  if (boards.finish(e)) return
  if (cuts.finish(e)) return
  if (cropper.finish(e)) return
  if (selections.end(e)) return
  if (vectors.up(e)) return
  if (!drag || drag.pid !== e.pointerId) return
  const a = drag
  if (a.kind === 'move' && a.frame) {
    cancelAnimationFrame(a.frame)
    if (e.type !== 'pointercancel') moveFrame(a)
    if (drag !== a) return
  }
  drag = null
  if (a.kind === 'move') guides.stop()
  if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
  if (e.type === 'pointercancel') {
    paint()
    context()
    bounds()
    return
  }
  if (a.kind === 'text') {
    bounds()
    const r = a.rect
    if (r && Math.min(r.width, r.height) * tab.zoom >= 4) {
      check(Math.max(r.width, r.height) <= 16384, '文字框宽、高不能超过 16384 px')
      return quickText(null, r.x, r.y, r)
    }
    const l = !a.newText && at(a.x, a.y, tab.doc.layers, false, true)
    if (l?.type === 'text') {
      select(l.id)
      return quickText(l)
    }
    return quickText(null, a.x, a.y)
  }
  const before = tab.doc
  try {
    if (a.op) apply(a.op, '移动图层', undefined, a.prepared)
    if (a.kind === 'gradient') areas.finish(a)
    if (a.kind === 'move' && a.src.children) select(a.src.id)
    if (patches.enabled(a.kind)) patches.finish(a)
    if (a.painting) pens.finish(e, a)
  } finally {
    context()
    // A committed move or stroke has just done a full refresh in apply.
    if (tab.doc === before || (!a.painting && !a.op)) paint()
    bounds()
  }
}
viewport.onpointerdown = (e) => safe(() => start(e))
viewport.onpointermove = (e) => {
  try {
    move(e)
  } catch (error) {
    drag = null
    selections.cancel()
    paint()
    bounds()
    warn(error)
  }
}
viewport.onpointercancel = viewport.onpointerup = (e) => safe(() => finish(e))
viewport.onwheel = (e) => {
  e.preventDefault()
  if (tab)
    zoomTo(
      tab.zoom * Math.exp(-clamp(e.deltaY, -150, 150) * (e.ctrlKey ? 0.012 : 0.002)),
      e.clientX,
      e.clientY,
      e.shiftKey,
    )
}
viewport.ondblclick = (e) =>
  safe(() => {
    if (cuts.active()) return cuts.double(e)
    if (tool === 'artboard' || e.target.closest('[data-board-label]')) return boards.command('update')
    if (cropper.active()) return cropper.command('ok')
    if (selections.kind() === 'polygon') return selections.completePoly()
    if (tool === 'direct') return vectors.double(e)
    if (tool === 'gradient') return areas.double(e, ...point(e))
    const l = at(...point(e))
    if (tool === 'move' && l?.placedLayer) {
      select(l.id)
      return smart.run('edit')
    }
    if (tool === 'move' && l?.vectorFill) {
      select(l.id)
      return cmd('path-edit')
    }
    if (tool === 'move' && l?.type === 'text') quickText(l)
  })
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'),
    ds = b?.dataset
  if (!tab || document.querySelector('dialog[open]')) return
  safe(() => {
    if (selections.shortcut(e)) return
    if (ds?.action?.startsWith('eye-') && e.altKey) {
      select(+ds.action.slice(4))
      return cmd('layers:solo')
    }
    if (ds?.action?.startsWith('layers:linkBadge:') && e.shiftKey) {
      select(+ds.action.split(':')[2])
      return cmd('layers:toggleLink')
    }
    if (ds?.action?.startsWith('menu:')) return popup(ds.action.slice(5), b)
    if (ds?.action) return cmd(ds.action)
    if (ds?.menu) return popup(ds.menu, b)
    if (ds?.upper) return showUpper(ds.upper)
    if (ds?.page) {
      page = ds.page
      if (page !== 'channels') tab.channel = ''
      layers()
      bounds()
      return paint()
    }
    const t = e.target.closest('[data-tab]'),
      l = e.target.closest('[data-id]'),
      row = e.target.closest('[data-action]')
    if (t) return activate(tabs[+t.dataset.tab])
    if (l) {
      const layerId = +l.dataset.id
      if ((e.metaKey || e.ctrlKey) && e.target.closest('.thumb')) {
        const action = e.target.closest('.mask') ? 'mask' : 'transparency'
        return apply(
          {
            op: 'select',
            kind: action,
            id: layerId,
            mode:
              e.altKey && e.shiftKey ? 'intersect' : e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'replace',
          },
          '载入图层选区',
        )
      }
      return select(
        layerId,
        e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : false,
        !!e.target.closest('.mask'),
      )
    }
    if (row) return cmd(row.dataset.action)
  })
})
$('#stack').ondblclick = (e) =>
  safe(() => {
    if (e.target.closest('button,.mask')) return
    const row = e.target.closest('[data-id]')
    if (!row) return
    select(+row.dataset.id)
    if (e.target.closest('em')) cmd('styles')
    else if (active().placedLayer) return smart.run('edit')
    else if (active().type === 'text') editText(active())
    else if (active().vectorFill?.type === 'pattern' && !active().vectorMask) cmd('pattern:edit')
    else if (active().vectorFill) cmd('path-edit')
    else if (active().adjustment) cmd('editAdjustment')
    else cmd('rename')
  })
$('#stack').oncontextmenu = (e) => {
  const row = e.target.closest('[data-id]')
  if (row) {
    e.preventDefault()
    if (!tab.selected.includes(+row.dataset.id)) select(+row.dataset.id)
    if (e.target.closest('.eye')) return popup('图层标记', null, e.clientX, e.clientY)
    popup(active().placedLayer ? '智能对象' : '图层', null, e.clientX, e.clientY)
  }
}
let dragging, dragFilter
$('#stack').ondragstart = (e) => {
  const fxRow = e.target.closest('[data-fx]')
  if (fxRow) {
    dragFilter = fxRow.dataset.fx.split(':').map(Number)
    e.dataTransfer.setData('text/plain', fxRow.dataset.fx)
    e.dataTransfer.effectAllowed = 'move'
    return
  }
  const row = e.target.closest('[data-id]')
  if (row) {
    dragging = +row.dataset.id
    if (!tab.selected.includes(dragging)) select(dragging)
    e.dataTransfer.setData('text/plain', row.dataset.id)
    e.dataTransfer.effectAllowed = 'move'
  }
}
function clearLanding() {
  document.querySelectorAll('[data-landing]').forEach((el) => delete el.dataset.landing)
}
$('#stack').ondragend = () => {
  clearLanding()
  dragging = null
  dragFilter = null
}
$('#stack').ondragover = (e) => {
  if (dragging || dragFilter) e.preventDefault()
  if (dragging) {
    const row = e.target.closest('[data-id]')
    clearLanding()
    if (row && !tab.selected.includes(+row.dataset.id)) row.dataset.landing = dropTarget(row, e)
    const v = $('#rows'),
      r = v.getBoundingClientRect()
    if (e.clientY < r.top + 20) v.scrollTop -= 10
    if (e.clientY > r.bottom - 20) v.scrollTop += 10
  }
}
$('#stack').ondrop = (e) =>
  safe(() => {
    if (dragFilter) {
      e.preventDefault()
      const fxRow = e.target.closest('[data-fx]')
      if (!fxRow) return
      const [target, to] = fxRow.dataset.fx.split(':').map(Number)
      const [id, index] = dragFilter
      if (id === target && index !== to) return fx.run('fx-stack:' + id + ':' + index + ':move:' + to)
      return
    }
    const row = e.target.closest('[data-id]')
    if (!row || !dragging) return
    e.preventDefault()
    clearLanding()
    const target = +row.dataset.id
    dragging = null
    if (tab.selected.includes(target)) return
    const where = dropTarget(row, e)
    if (where === 'insideTop') tab.closed.delete(target)
    apply({ op: 'reorder', ids: tab.selected, relativeTo: target, where }, '调整图层顺序')
  })
const shortcuts = {
  k: 'palette',
  n: 'new',
  o: 'open',
  s: 'save',
  e: 'layers:merge',
  w: 'closeTab',
  z: 'undo',
  y: 'redo',
  d: 'deselect',
  a: 'selectAll',
  g: 'group',
  j: 'duplicate',
  l: 'tone:levels',
  m: 'tone:curves',
  u: 'tone:hue/saturation',
  b: 'tone:color balance',
  i: 'invert',
  t: 'resizeLayer',
  r: 'rulers',
  0: 'fit',
  1: 'actual',
  '=': 'zoomIn',
  '+': 'zoomIn',
  '-': 'zoomOut',
  '[': 'lower',
  ']': 'raise',
}
document.addEventListener('keydown', (e) => {
  if (!tab || document.querySelector('dialog[open]')) return
  if (e.target.isContentEditable || e.isComposing || e.keyCode === 229) return
  if (e.target.matches('input,textarea,select')) {
    if (e.key === 'Enter') e.target.blur()
    if (e.key === 'Escape') {
      e.target.blur()
      if (searching) cmd('search')
    }
    return
  }
  try {
    if (
      keySettings.keyboard(e) ||
      deck.keyboard(e) ||
      actions.keyboard(e) ||
      clipboard.keyboard(e) ||
      boards.key(e) ||
      cuts.key(e) ||
      timeline.keyboard(e) ||
      cropper.key(e) ||
      analysis.keyboard(e) ||
      guides.keyboard(e) ||
      areas.keyboard(e) ||
      selections.keyboard(e) ||
      vectors.keyboard(e) ||
      pens.keyboard(e)
    ) {
      e.preventDefault()
      return
    }
  } catch (error) {
    e.preventDefault()
    warn(error)
    return
  }
  const modifier = e.ctrlKey || e.metaKey,
    key = e.key.toLowerCase()
  let action
  if (modifier && e.altKey && e.code === 'KeyO') {
    e.preventDefault()
    return safe(() => cmd(e.shiftKey ? 'recent' : 'library'))
  }
  if (modifier && e.altKey && !e.shiftKey && e.code === 'KeyW') {
    e.preventDefault()
    return safe(() => cmd('closeAll'))
  }
  if (modifier) {
    const layerKey =
      e.code === 'KeyE'
        ? e.shiftKey
          ? e.altKey
            ? 'layers:stamp'
            : 'layers:visible'
          : 'layers:merge'
        : e.shiftKey && e.altKey && e.code === 'KeyW'
          ? 'export'
          : e.altKey && e.code === 'KeyA'
            ? 'layers:all'
            : e.shiftKey && e.code === 'KeyG'
              ? 'layers:ungroup'
              : e.shiftKey && e.code === 'BracketLeft'
                ? 'layers:back'
                : e.shiftKey && e.code === 'BracketRight'
                  ? 'layers:front'
                  : ''
    if (layerKey) {
      e.preventDefault()
      return safe(() => cmd(layerKey))
    }
  }
  if (modifier && e.shiftKey && (e.code === 'KeyL' || (!e.altKey && e.code === 'KeyB'))) {
    e.preventDefault()
    return safe(() => cmd('autoTone:' + (e.code === 'KeyB' ? 'color' : e.altKey ? 'contrast' : 'tone')))
  }
  if (modifier && !e.altKey && e.code === 'KeyY') {
    e.preventDefault()
    return safe(() => cmd(e.shiftKey ? 'profile:gamut' : 'profile:toggle'))
  }
  if (modifier && e.altKey && e.shiftKey && e.code === 'KeyI') {
    e.preventDefault()
    return safe(() => cmd('fileInfo'))
  }
  if (modifier && e.altKey && e.shiftKey && e.code === 'KeyC') {
    e.preventDefault()
    return safe(() => cmd('contentScale'))
  }
  if (modifier && e.altKey && ['KeyI', 'KeyC'].includes(e.code)) {
    e.preventDefault()
    return safe(() => cmd(e.code === 'KeyI' ? 'imageSize' : 'canvasSize'))
  }
  if (modifier && e.shiftKey && !e.altKey && e.code === 'KeyX') {
    e.preventDefault()
    return safe(() => cmd('fx:liquify'))
  }
  if (modifier && !e.altKey && !e.shiftKey && /^[2-6]$/.test(key)) {
    const n = Number(key) - 3
    if (n === -1 || (!tab.doc.fixedChannels && n < (componentNames[tab.doc.mode]?.length || 0))) {
      e.preventDefault()
      return safe(() => cmd('channel-view-' + (n < 0 ? '' : 'c' + n)))
    }
  }
  if (modifier)
    action =
      e.shiftKey && key === 'a'
        ? 'fx:camera raw'
        : e.altKey && e.code === 'KeyF'
          ? 'fx-repeat'
          : e.shiftKey && key === 's'
            ? 'smart-saveCopy'
            : e.altKey && e.shiftKey && e.code === 'KeyB'
              ? 'tone:black & white'
              : e.altKey && e.code === 'KeyG'
                ? 'clipLayer'
                : e.shiftKey && key === 'm'
                  ? 'curves'
                  : e.shiftKey && key === 'z'
                    ? 'redo'
                    : e.shiftKey && key === 'n'
                      ? 'newLayer'
                      : shortcuts[key]
  else if (key === 'escape') {
    if (drag) {
      guides.stop()
      if (viewport.hasPointerCapture(drag.pid)) viewport.releasePointerCapture(drag.pid)
      drag = null
      paint()
      bounds()
      return
    }
    action = 'deselect'
  } else if (key === ' ') {
    space = true
    viewport.style.cursor = 'grab'
    e.preventDefault()
    return
  } else if (key === 'tab') action = e.shiftKey ? 'panelOnly' : 'panels'
  else if (key === 'x') action = 'swap'
  else if (key === 'd') defaultColors()
  else if (key === 'c' && e.shiftKey)
    action = tool === 'slice' ? 'tool-sliceSelect' : tool === 'sliceSelect' ? 'tool-crop' : 'tool-slice'
  else if (key === 'v' && e.shiftKey) action = tool === 'artboard' ? 'tool-move' : 'tool-artboard'
  else if (key === 'b' && e.shiftKey) {
    action = 'tool-pencil'
  } else if (key === 'backspace' || key === 'delete')
    action = e.altKey ? 'fill' : tab.selection ? 'clear' : 'delete'
  else if (key.startsWith('arrow') && tool === 'move') {
    const l = active(),
      step = e.shiftKey ? 10 : 1
    e.preventDefault()
    return safe(() =>
      apply(
        {
          op: 'transform',
          ids: tab.selected,
          target: tab.selection && tab.selected.length === 1 && l.type === 'pixel' ? 'selection' : 'layers',
          matrix: [
            1,
            0,
            0,
            1,
            step * ({ arrowright: 1, arrowleft: -1 }[key] || 0),
            step * ({ arrowdown: 1, arrowup: -1 }[key] || 0),
          ],
        },
        '移动图层',
      ),
    )
  } else {
    const t = tools.find((t) => t?.[3] === e.key.toUpperCase())
    if (t) action = 'tool-' + t[0]
  }
  if (action) {
    e.preventDefault()
    safe(() => cmd(action))
  }
})
document.addEventListener('keyup', (e) => {
  if (e.key === ' ' && space) {
    space = false
    context()
  }
})
window.onblur = () => {
  space = false
}
$('#largeFiles').onchange = async (e) => {
  const [file] = e.target.files
  e.target.value = ''
  if (file) await safe(() => readRecent(file, true))
}
for (const key of ['place', 'files', 'cameraFiles']) {
  $('#' + key).onchange = async (e) => {
    const files = [...e.target.files]
    e.target.value = ''
    await openFiles(files, key === 'place')
  }
}
document.ondragover = (e) => {
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault()
    $('#drop').classList.add('show')
  }
}
document.ondragleave = (e) => {
  if (!e.relatedTarget) $('#drop').classList.remove('show')
}
document.ondrop = async (e) => {
  e.preventDefault()
  $('#drop').classList.remove('show')
  if (document.querySelector('#updateDialog[open]')) return
  const placeImage = e.altKey,
    placeObject = e.shiftKey
  await openFiles(Array.from(e.dataTransfer.files), placeImage, placeObject)
}
new ResizeObserver(() => {
  if (tab) {
    if (tab.fitting) center(tab)
    place()
  }
}).observe(viewport)
if (!desktop)
  window.addEventListener('beforeunload', (e) => {
    if (tabs.some(changed)) {
      e.preventDefault()
      e.returnValue = true
    }
  })
async function init() {
  showUpper('color')
  try {
    await loadDemo()
  } catch (error) {
    newTab(createDocument(1280, 800, '#ffffff'), '未命名.psd')
    warn(error)
  }
  try {
    layout.boot()
    keySettings.boot()
    window.photoSuperCaptureKey = keySettings.native
  } catch (e) {
    warn(e)
  }
  recovery.start()
  window.photoSuperOpen = async (file) => {
    try {
      const start = tab
      const accepted = await readFile(file)
      return tab !== start || accepted === true
    } catch (error) {
      warn(error)
      return false
    }
  }
  window.photoSuperCommand = (key) => safe(() => cmd(key))
  if (desktop?.finishClose) window.photoSuperRequestClose = () => safe(closeWindow)
  updates.start()
}
init()
