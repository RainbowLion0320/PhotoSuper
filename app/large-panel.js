import {
  escape,
  field,
  choose,
  options,
  onDialogClose,
  showDialog,
  toast,
  displayKey,
  hintKey,
} from './ui.js'
import { openDocument, renderDocument } from '../core/document.js'
import { componentNames } from '../core/channels.js'
import { displayCanvas } from '../core/color-view.js'
import { readHeader, requiresWindow, psdModes } from '../core/psd-header.js'
import { largeIndex } from '../core/large-index.js'
import { fileSource, readRange } from '../core/large-source.js'
import { readWindow, windowTarget } from '../core/large-window.js'
import { flipLarge } from '../core/large-version.js'
import { renameLarge } from '../core/large-records.js'
import { returnWindow } from '../core/large-edit.js'
import { targetPermission } from '../core/large-target.js'
import { check } from '../core/surface.js'
import { navigatorCanvas } from './large-navigator.js'

const mime = 'image/vnd.adobe.photoshop'
function destination(s, selection) {
  if (selection.layer == null && selection.channel == null) {
    if (s.ambiguous || s.codec > 3) return { warning: '原稿的合成区域只能单独保存。' }
    return { kind: 'merged' }
  }
  try {
    const { kind } = targetPermission(s, selection)
    return {
      kind,
      label: { mask: '蒙版', layer: '图层像素', layerChannel: '图层通道', channel: '文档通道' }[kind],
    }
  } catch (e) {
    return { warning: e.message }
  }
}
const formatSize = (n) =>
  n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GiB' : (n / 1024 ** 2).toFixed(2) + ' MiB'
const scaleText = (w, h) => w.toLocaleString() + ' × ' + h.toLocaleString() + ' px'
const summary = (s) =>
  (s.psb ? 'PSB' : 'PSD') +
  '  ·  ' +
  psdModes[s.mode] +
  ' / ' +
  s.depth +
  ' 位  ·  ' +
  formatSize(s.source.size)
const fileName = (file, s, note) =>
  file.name.replace(/\.(?:ps[db]|psdt|pdd)$/i, '') + ' - ' + note + (s.psb ? '.psb' : '.psd')
const feature = (key, name) => `<button type="button" data-large="${key}">${name}</button>`

export async function needsRegion(file) {
  if (file.large || file.size > 512 * 1024 * 1024) return true
  const bytes = await readRange(fileSource(file), 0, 26)
  return requiresWindow(readHeader(bytes), file.size)
}
export async function saveLargeParts(file, name, output, download, signal, progress) {
  if (signal.aborted) return false
  if (file.saveParts) return file.saveParts(name, output, signal, progress)
  const parts = output.parts.map((p) =>
    p instanceof Uint8Array ? p : file.slice(p.start, p.start + p.length),
  )
  const blob = new Blob(parts, { type: mime })
  check(blob.size === output.size, '副本字节总数不符')
  return download(name, blob, mime)
}
const display = (d) => displayCanvas(d, renderDocument(d))

export async function largePanel(file, { newTab, download, headers }, continuation) {
  const stages = continuation?.stages || []
  let preferred = continuation && (continuation.selection || {})
  const lastBox = continuation?.box
  const controller = new AbortController()
  const { signal } = controller
  const select = `<div class="largePanel">
  <section class="largePicture">
    <div class="largeTitle"><strong>${escape(file.name)}</strong><span class="note" data-large-info></span></div>
    <div class="largeView"><canvas tabindex="0" aria-label="框选要编辑的区域，方向键移动"></canvas><div data-large-loading>正在读取文档结构…</div></div>
    <div class="largeTools"><span data-large-size></span>${feature('detail', '100% 看细节')}</div>
  </section>
  <section class="largeControls">
    ${continuation ? '<div class="largeStage"><b>选取下一处</b><span>已暂存 ' + stages.length + ' 处，当前预览包含这些修改。取消可回到上一个区域。</span></div>' : ''}
    <div class="largeSwitch" ${continuation ? 'hidden' : ''}>${feature('region', '打开区域')}${feature('rename', '图层改名')}${feature('convert', '转换格式')}</div>
    <div data-large-convert hidden>
     <b data-format-target></b>
     <p class="note">转换整份文件，保留画布尺寸、位深和图层结构。已有的智能对象不转格式。</p>
     <div data-format-limit class="note"></div>
    </div>
    <label>图像来源<select name="target" disabled></select></label>
    <label data-large-channel>通道<select name="plane" disabled></select></label>
    <div data-large-name hidden>${field('新名称', 'rename', '', 'text', 'maxlength="255" disabled')}<p class="note">只更新指定记录的图层名，按原始尺寸另存文档。像素与内嵌对象原样保留。</p></div>
    <div data-large-crop>
    <div class="largePair">${['X', 'Y', '宽度', '高度'].map((label, i) => field(label, ['x', 'y', 'width', 'height'][i], i < 2 ? 0 : 1, 'number', 'step="1" min="' + (i < 2 ? 0 : 1) + '"')).join('')}</div>
    <div class="largePresets">${feature('center', '居中')}${feature('square', '2048 方形')}${feature('fit', '最大可编辑')}</div>
    <div class="largeCount"><b data-large-total></b><span data-large-channel-count></span></div>
    <p class="note" data-large-help></p>
    </div>
    <div class="note" data-large-status role="status"></div>
  </section></div>`
  let form,
    s,
    view,
    target,
    box,
    settings,
    loading,
    detail,
    rename = false,
    converting = false,
    working = false,
    done
  let pending, zoomJob, overview, mergedOverview
  const closed = new Promise((resolve) => {
    done = resolve
  })
  const q = (sel) => form.querySelector(sel),
    button = (k) => q('[data-large="' + k + '"]')
  const coords = ['x', 'y', 'width', 'height']
  const status = (text) => {
    if (!signal.aborted) q('[data-large-status]').textContent = text
  }
  const error = (text) => {
    if (!signal.aborted) q('#formerror').textContent = text
  }
  function busy(text = '') {
    loading = !!text
    q('[data-large-loading]').hidden = !text
    q('[data-large-loading]').textContent = text
    q('.primary').disabled =
      working ||
      (!converting &&
        !rename &&
        (loading || !box || !fits(box) || (continuation && !!destination(s, settings).warning)))
  }
  function fits({ width, height }) {
    return (
      width <= 16384 &&
      height <= 16384 &&
      width * height <= 40000000 &&
      Math.ceil((width * s.depth) / 8) * height * channels() <= 160 * 1024 * 1024
    )
  }
  function channels() {
    return target.scalar ? 1 : target.r ? target.r.channels.filter((c) => c.id >= -1).length : s.channels
  }
  function setBox(r) {
    if (!target) return
    const width = Math.max(1, Math.min(target.width, r.width)),
      height = Math.max(1, Math.min(target.height, r.height))
    box = {
      width,
      height,
      x: Math.round(Math.min(target.width - width, Math.max(0, r.x))),
      y: Math.round(Math.min(target.height - height, Math.max(0, r.y))),
    }
    for (const k of coords) form.elements[k].value = box[k]
    view.rect(box)
    const count = Math.ceil((width * s.depth) / 8) * height * channels()
    q('[data-large-total]').textContent = scaleText(width, height)
    q('[data-large-channel-count]').textContent = channels() + ' 通道 · 原始样本 ' + formatSize(count)
    const dest = destination(s, settings)
    q('.primary').disabled = loading || working || !fits(box) || !!(continuation && dest.warning)
    q('[data-large-help]').textContent = !fits(box)
      ? '范围过大，请缩小选区，或选择「最大可编辑」。'
      : dest.warning
        ? '可另存区域。' + dest.warning
        : dest.label
          ? '可存回原' + dest.label + '。显示原始样本，存回时会合并区域内的编辑并验证新副本。'
          : s.codec >= 2
            ? '按原始精度编辑。存回大稿时需顺序读取整个 ZIP 合成图，重新编码后上限 256 MiB。'
            : '按原始精度打开合成图区域。在新标签页编辑后，可存回原尺寸的大文档副本。'
    q('[data-large-help]').classList.toggle('warn', !fits(box) || !!dest.warning)
    if (detail) refreshDetail()
  }
  function center(width, height) {
    setBox({ x: (target.width - width) / 2, y: (target.height - height) / 2, width, height })
  }
  function fit() {
    const { width: w, height: h } = target
    const pixels = Math.min(40000000, (160 * 1024 * 1024) / ((s.depth / 8) * channels()))
    const k = Math.min(1, 16384 / Math.max(w, h), Math.sqrt(pixels / (w * h)))
    center(Math.max(1, Math.floor(k * w)), Math.max(1, Math.floor(k * h)))
  }
  async function refreshDetail() {
    zoomJob?.abort()
    const job = (zoomJob = new AbortController())
    if (!detail) {
      view.detail(null)
      return
    }
    const canvas = q('canvas')
    const width = Math.max(1, Math.min(canvas.clientWidth, box.width))
    const height = Math.max(1, Math.min(canvas.clientHeight, box.height))
    const region = {
      x: box.x + Math.floor((box.width - width) / 2),
      y: box.y + Math.floor((box.height - height) / 2),
      width,
      height,
    }
    try {
      const win = await readWindow(s, { ...settings, region }, job.signal)
      if (!job.signal.aborted) view.detail(display(openDocument(win.bytes)))
    } catch (e) {
      if (!job.signal.aborted) error(e.message)
    }
  }
  function setDetail(flag) {
    detail = flag
    button('detail').textContent = flag ? '返回全图' : '100% 看细节'
    refreshDetail()
  }
  async function refresh() {
    pending?.abort()
    const job = (pending = new AbortController())
    const f = form.elements
    box = target = null
    error('')
    setDetail(false)
    view.set(null, 1, 1)
    const layer = f.target.value === 'merged' ? undefined : +f.target.value
    const plane = f.plane.value
    settings = {
      layer,
      ...(plane === 'user' || plane === 'real'
        ? { mask: plane }
        : plane && plane !== 'all'
          ? { channel: +plane }
          : {}),
    }
    const r = s.records[layer]
    if (rename && r) f.rename.value = r.name
    button('detail').disabled = true
    q('[data-large-size]').textContent = ''
    if ((r?.divider && !settings.mask) || (!f.plane.options.length && r)) {
      busy(rename ? '图层组或无缓存像素的记录' : '此图层没有可读取的像素')
      return
    }
    try {
      busy('载入总览…')
      const current = windowTarget(s, settings)
      const crop = await readWindow(s, { ...settings, maxSize: 1220 }, job.signal, (n) =>
        busy('载入总览 ' + Math.floor(n * 100) + '%'),
      )
      if (job.signal.aborted) return
      const d = openDocument(crop.bytes)
      target = current
      const w = target.width,
        h = target.height
      overview = display(d)
      if (!r && !target.scalar) mergedOverview = overview
      view.set(overview, w, h)
      q('[data-large-size]').textContent =
        scaleText(w, h) + (r ? ' · 起点 ' + target.x + ', ' + target.y : '')
      button('detail').disabled = rename
      if (!rename && preferred && lastBox) {
        const { x, y, width, height } = lastBox
        setBox({
          x: x + width * 2 <= w ? x + width : x,
          y: x + width * 2 > w && y + height * 2 <= h ? y + height : y,
          width: Math.min(w, width),
          height: Math.min(h, height),
        })
        preferred = null
      } else if (!rename) center(Math.min(w, 2048), Math.min(h, 2048))
      busy()
      status(
        s.inferredAlpha
          ? '未命名的额外通道按透明度解释，请核实。'
          : rename
            ? '按图层列表选择记录，原文件保持不变。'
            : s.noComposite
              ? '原稿缺少合成图，已显示图层通道。'
              : '拖动框内移动，拖动边角缩放。按住 ⌥ 可重新框选。',
      )
    } catch (e) {
      if (!job.signal.aborted) {
        target = null
        box = null
        busy(e.message)
        status('可以尝试其他图层或通道。')
      }
    }
  }
  function planeList() {
    const f = form.elements,
      r = s.records[f.target.value]
    const values = {}
    if (!r || (!r.divider && r.channels.some((c) => c.id === 0 && c.length > 2)))
      values.all = r ? '本层像素' : '全部通道'
    const components = componentNames[psdModes[s.mode]] || []
    const channels = r
      ? r.channels.filter((c) => c.length > 2).map((c) => c.id)
      : Array.from({ length: s.channels }, (_, i) => i)
    for (const id of channels) {
      if (id < -3 || s.depth === 1 || (r?.divider && id > -2)) continue
      const name =
        id === -2
          ? r.ranges >= r.mask + 22 && r.bytes[r.mask + 21] & 8
            ? '矢量蒙版缓存 · 只读'
            : '用户蒙版'
          : id === -3
            ? '真实用户蒙版'
            : id === -1 || (!r && s.hasMergedAlpha && id === components.length)
              ? '透明度'
              : components[id] || '通道 ' + (id + 1)
      values[id === -2 ? 'user' : id === -3 ? 'real' : 'c' + id] = name
    }
    const plane = preferred?.mask || (preferred?.channel != null ? 'c' + preferred.channel : 'all')
    f.plane.innerHTML = options(values, plane in values ? plane : Object.keys(values)[0]).replaceAll(
      'value="c',
      'value="',
    )
    f.plane.disabled = f.plane.options.length < 2 || rename
    refresh()
  }
  function fillTargets() {
    const values = {}
    if (!s.noComposite && !rename) values.merged = '合成图'
    for (const r of s.records.slice().reverse()) {
      if (r.divider === 3 || (!rename && !r.channels.some((c) => c.length > 2 && (!r.divider || c.id <= -2))))
        continue
      values['r' + r.index] =
        (r.divider ? '组 · ' : r.hidden ? '隐藏 · ' : '') + (r.name || '未命名') + '  [' + r.index + ']'
    }
    const f = form.elements
    check(Object.keys(values).length, '文件没有可定位的图层或合成图')
    const old = preferred?.layer != null ? 'r' + preferred.layer : 'r' + f.target.value
    f.target.innerHTML = options(values, old in values ? old : Object.keys(values)[0]).replaceAll(
      'value="r',
      'value="',
    )
    f.target.disabled = false
    planeList()
  }
  function changeMode(flag, convert = false) {
    if (!s || working) return
    rename = flag
    converting = convert
    q('[data-large-convert]').hidden = !convert
    button('convert').classList.toggle('active', convert)
    form.elements.target.closest('label').hidden = convert
    button('rename').classList.toggle('active', flag)
    button('region').classList.toggle('active', !flag && !convert)
    q('[data-large-name]').hidden = !flag
    q('[data-large-channel]').hidden = q('[data-large-crop]').hidden = flag || convert
    for (const k of coords) form.elements[k].disabled = flag || convert
    form.elements.rename.disabled = !flag
    if (convert) {
      pending?.abort()
      setDetail(false)
      error('')
      button('detail').disabled = true
      const dest = s.psb ? 'PSD' : 'PSB',
        ok = !s.psb || Math.max(s.width, s.height) <= 30000
      q('[data-format-target]').textContent =
        (s.psb ? 'PSB' : 'PSD') + '  →  ' + dest + '　' + scaleText(s.width, s.height)
      q('[data-format-limit]').textContent = ok
        ? s.psb
          ? '转换后须符合 PSD 的尺寸和容量限制。'
          : '只改写外层结构与压缩行表，原文件不会被替换。'
        : 'PSD 单边最多 30,000 像素。请打开一个区域，或继续使用 PSB。'
      q('[data-format-limit]').classList.toggle('warn', !ok)
      q('.primary').textContent = '存储 ' + dest + ' 副本'
      view.set(mergedOverview, s.width, s.height)
      busy(mergedOverview ? '' : '转换整份文档，无需读取预览')
      q('[data-large-size]').textContent = scaleText(s.width, s.height)
      q('.primary').disabled = !ok
      status('')
      return
    }
    q('.primary').textContent = flag ? '另存原尺寸副本' : '打开区域'
    fillTargets()
  }
  showDialog(
    continuation ? '连续编辑大文档' : '分区打开大文档',
    select,
    '打开区域',
    async () => {
      if (working || !s) return false
      if (!rename && !converting) check(target && box && fits(box) && !loading, '请选择可读取的区域')
      const f = form.elements
      const layer = settings?.layer
      try {
        working = true
        for (const control of q('.largeControls').querySelectorAll('button,input,select')) {
          if (!control.disabled) {
            control.dataset.largeDisabled = ''
            control.disabled = true
          }
        }
        q('.primary').disabled = true
        if (converting) {
          status('核验区段和压缩行表…')
          const result = await flipLarge(s, signal, (n) => status('转换并校验 ' + Math.floor(n * 100) + '%'))
          const name = fileName(file, result.index, '换版')
          if (
            !(await saveLargeParts(file, name, result.output, download, signal, (n) =>
              status('存储 ' + Math.floor(n * 100) + '%'),
            ))
          )
            return false
          toast('已生成 ' + name)
          return
        }
        if (rename) {
          pending?.abort()
          status('正在校验图层记录…')
          const out = await renameLarge(s, layer, f.rename.value, signal)
          const name = fileName(file, s, '改名')
          if (
            !(await saveLargeParts(file, name, out.output, download, signal, (n) =>
              status('存储 ' + Math.floor(n * 100) + '%'),
            ))
          )
            return false
          toast('已生成 ' + name)
          return
        }
        if (continuation) check(!destination(s, settings).warning, '请选择可写回的区域')
        const region = { ...box }
        status('正在读取原始样本…')
        const win = await readWindow(s, { ...settings, region }, signal, (n) =>
          status('读取原始样本 ' + Math.floor(n * 100) + '%'),
        )
        if (signal.aborted) return false
        const d = openDocument(win.bytes)
        const name =
          file.name.replace(/\.(?:ps[db]|psdt|pdd)$/i, '') +
          ' · ' +
          win.name +
          ' ' +
          win.origin.x +
          ',' +
          win.origin.y +
          '.psd'
        const t = newTab(d, name, null, '打开大文档区域')
        const dest = destination(s, settings)
        if (!dest.warning) {
          file.retain?.()
          t.large = { s, win, file, overview, label: dest.label, token: {}, stages, pending: !!stages.length }
          headers()
          if (stages.length) toast('含 ' + stages.length + ' 处暂存修改。用「存回大稿」一次写入完整副本。')
          else
            toast('可用「存回大稿」生成原尺寸副本。' + displayKey('save', hintKey('⌘S')) + ' 单独保存区域。')
        }
      } finally {
        working = false
        if (!signal.aborted) {
          for (const c of form.querySelectorAll('[data-large-disabled]')) {
            delete c.dataset.largeDisabled
            c.disabled = false
          }
          q('.primary').disabled = false
          status('')
        }
      }
    },
    (el) => {
      form = el
      view = navigatorCanvas(q('canvas'), (r) => {
        if (!working && !rename && !converting) setBox(r)
      })
      onDialogClose(form, () => {
        controller.abort()
        pending?.abort()
        zoomJob?.abort()
        view.close()
        done()
      })
      busy('正在读取文档结构…')
      const f = el.elements
      f.target.onchange = planeList
      f.plane.onchange = refresh
      for (const k of coords)
        f[k].onchange = () => {
          if (box) setBox({ ...box, [k]: Math.round(f[k].valueAsNumber || 0) })
        }
      button('detail').onclick = () => setDetail(!detail)
      button('detail').disabled = true
      button('center').onclick = () => box && center(box.width, box.height)
      button('square').onclick = () => target && center(2048, 2048)
      button('fit').onclick = () => target && fit()
      button('convert').onclick = () => changeMode(false, true)
      button('rename').onclick = () => changeMode(true)
      button('region').onclick = () => changeMode(false)
    },
  )
  try {
    s = continuation?.s ?? (await largeIndex(fileSource(file), signal))
    if (!signal.aborted) {
      q('[data-large-info]').textContent = summary(s)
      button('convert').disabled = s.ambiguous
      button('rename').disabled = !s.records.length || s.ambiguous
      changeMode(
        !continuation &&
          !!s.noComposite &&
          s.records.length > 0 &&
          !s.records.some((r) => !r.divider && r.channels.some((c) => c.length > 2)),
      )
    }
  } catch (e) {
    if (!signal.aborted) {
      error(e.message)
      busy('请检查原文件')
    }
  }
  return closed
}

// Stages are immutable snapshots. Refer to an open tab by a small token,
// never pin all of a closed tab's canvases and undo history in the chain.
export function largeSavePanel(tab, host) {
  const { download, validate, done, tabs, closing } = host
  check(tab.large, '请先从「分区打开大文档」打开可写回的区域')
  validate(tab)
  const { s, file, win, overview } = tab.large,
    { box } = win
  const doc = tab.doc,
    revision = tab.states[tab.index]
  const { label, stages, token } = tab.large
  const sourceTab = (stage) => tabs.find((t) => t.large?.token === stage.token)
  const stale = (stage) => {
    const t = sourceTab(stage)
    return t && t.states[t.index].revision !== stage.revision
  }
  const warning = stages.some(stale)
  const history = stages.length
    ? `<details class="largeStages"><summary>${stages.length} 处前序修改 · ${tab.large.pending ? '尚未写入文件' : '已随副本保存'}</summary>
   <ol>${stages.map((item) => '<li>' + escape(item.name) + '　' + item.changed + ' px' + (stale(item) ? ' · 来源已修改' : '') + '</li>').join('')}</ol>
   <p>使用每次暂存时的版本。各区域可重叠，按先后顺序合成。</p></details>`
    : ''
  let advancing = false,
    continuation,
    next
  const layered = !!s.records.length && !label
  const targetName = label
    ? (win.selection.mask ? win.name : label + ' · ' + win.name) +
      (win.selection.channel != null ? ' [' + win.selection.channel + ']' : '')
    : ''
  const note = label
    ? '将区域内的编辑合并写入原' + label + '，不新增图层。需要保留区域编辑层时，请同时单独保存区域。'
    : layered
      ? '把变化叠加到原稿顶层。智能对象包含整个区域的编辑稿，遮住未改像素。'
      : '原稿为合并图。仅更新区域内的合成通道。'
  const format = s.psb ? 'PSB' : 'PSD'
  const controller = new AbortController()
  const body = `<div class="largeReturn">
    <div class="largeTitle"><strong>${escape(file.name)}</strong><span class="note">${summary(s)}</span></div>
    ${history}
    ${warning ? '<label class="largeChanged"><input name="keepStage" type="checkbox" required> 前面有区域已再次修改。仍使用暂存快照，忽略该标签后续修改。</label>' : ''}
    <div class="largeSwitch">${feature('origin', label ? '目标位置' : '全图位置')}${feature('before', '修改前')}${feature('after', '修改后')}</div>
    <div class="largeMap"><canvas width="700" height="300"></canvas></div>
    <div class="largeTools"><span data-map-size></span><span data-target-name>${escape(targetName)}</span><b>X ${win.origin.x}　Y ${win.origin.y}</b></div>
    ${layered ? choose('新增图层', 'kind', { smart: '嵌入智能对象 · 保留区域编辑层', pixel: '像素图层 · 仅变化的像素' }, 'smart') + field('图层名', 'name', '区域 ' + box.x + ' · ' + box.y, 'text', 'maxlength="255"') : ''}
    ${layered && s.hasMergedAlpha ? '<label><input type="checkbox" name="wrap"> 需要隔离半透明修改时，将原图层编组并添加互补蒙版</label>' : ''}
    <div class="note">${note} 请另存为新文件，保留原稿。画面变更后会尝试更新已有的缩略图。${closing ? '' : '连续编辑时，暂存内容只在当前会话中有效。'}</div>
    <progress value="0" max="1"></progress><div role="status" class="note" data-return-info>将校验大文档结构与区域内所有样本。</div></div>`
  let form,
    working = false
  const progress = (v, text) => {
    if (controller.signal.aborted) return
    form.querySelector('progress').value = v
    form.querySelector('[data-return-info]').textContent = text
  }
  showDialog(
    '存回大文档副本',
    body,
    '存储 ' + format + ' 副本',
    async (data) => {
      if (working) return false
      const more = advancing
      working = true
      if (next) next.disabled = true
      form.querySelector('.primary').disabled = true
      const signal = controller.signal
      try {
        validate(tab)
        check(tab.doc === doc, '区域已变化，请重新打开存储窗口')
        progress(0.02, label ? '正在校验原' + label + '…' : '正在生成区域图层…')
        await new Promise((r) => setTimeout(r, 30))
        if (signal.aborted) return false
        const out = await returnWindow(
          s,
          win,
          doc,
          { kind: data.kind, name: data.name, wrap: !!data.wrap },
          signal,
          (n) => progress(0.74 * n, '正在校验副本 · ' + Math.floor(n * 100) + '%'),
        )
        if (signal.aborted) return false
        if (more) {
          const stage = {
            token,
            revision: revision.revision,
            kind: out.kind,
            changed: out.changed,
            name:
              win.name + ' · ' + win.origin.x + ', ' + win.origin.y + ' · ' + box.width + ' × ' + box.height,
          }
          continuation = {
            s: out.index,
            selection: win.selection,
            box,
            stages: out.kind === 'copy' ? stages : [...stages, stage],
          }
          return
        }
        const name = fileName(file, s, stages.length ? '连续编辑' : '区域编辑')
        progress(0.75, formatSize(out.output.size) + ' · ' + out.rows + ' 条通道行有改动')
        if (
          !(await saveLargeParts(file, name, out.output, download, signal, (n) =>
            progress(0.75 + 0.25 * n, '正在保存 ' + Math.floor(n * 100) + '%'),
          ))
        )
          return false
        tab.large.pending = false
        for (const entry of stages) {
          const t = sourceTab(entry)
          if (!t || stale(entry)) continue
          t.large.pending = false
          if (entry.kind === 'smart') t.saved = t.states[t.index]
        }
        done(tab, name, out.kind === 'smart' ? revision : null, out.thumbnailWarning)
      } finally {
        working = false
        if (next) next.disabled = false
        form.querySelector('.primary').disabled = false
      }
    },
    (el) => {
      form = el
      const canvas = el.querySelector('canvas'),
        g = canvas.getContext('2d')
      let before, after
      function show(key) {
        for (const b of el.querySelectorAll('[data-large]'))
          b.classList.toggle('active', b.dataset.large === key)
        const full = key === 'origin'
        const src = full
          ? overview
          : key === 'before'
            ? (before ??= display(openDocument(win.bytes)))
            : (after ??= display(doc))
        const w = full ? win.sourceWidth : src.width,
          h = full ? win.sourceHeight : src.height
        el.querySelector('[data-map-size]').textContent = scaleText(w, h)
        const k = Math.min((canvas.width - 18) / w, (canvas.height - 16) / h),
          x = (canvas.width - k * w) / 2,
          y = (canvas.height - k * h) / 2
        g.clearRect(0, 0, canvas.width, canvas.height)
        g.imageSmoothingQuality = 'high'
        g.drawImage(src, x, y, w * k, h * k)
        if (full) {
          const left = x + box.x * k,
            top = y + box.y * k,
            bw = Math.max(4, k * box.width),
            bh = Math.max(4, k * box.height)
          g.lineWidth = 6
          g.strokeStyle = '#122523'
          g.strokeRect(left, top, bw, bh)
          g.lineWidth = 3
          g.strokeStyle = '#9dffe0'
          g.strokeRect(left, top, bw, bh)
          g.beginPath()
          g.rect(x, y, w * k, h * k)
          g.rect(left, top, bw, bh)
          g.fillStyle = '#0003'
          g.fill('evenodd')
        }
      }
      for (const b of el.querySelectorAll('[data-large]')) b.onclick = () => show(b.dataset.large)
      show('origin')
      if (!closing) {
        next = document.createElement('button')
        next.type = 'button'
        next.dataset.large = 'next'
        next.textContent = '暂存并编辑下一处'
        next.title = '暂存在本次会话，最后一次性写入新文件'
        next.onclick = () => {
          advancing = true
          try {
            el.requestSubmit()
          } finally {
            advancing = false
          }
        }
        el.querySelector('.actions').prepend(next)
      }
      onDialogClose(el, () => {
        controller.abort()
        if (continuation) largePanel(file, host, continuation).catch((e) => toast(e.message))
      })
    },
  )
}
