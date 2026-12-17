import { anchorMask } from '../core/raw-regions.js'
import { rawSettings, rawChanges, rawDimensions, rawProfiles, rawProfileId } from '../core/raw-options.js'
import { readRawXmp, writeRawXmp } from '../core/raw-xmp.js'
import { developedDocument, rawMaterial, updateDeveloped } from '../core/raw-record.js'
import { check } from '../core/surface.js'
import { displayCanvas } from '../core/color-view.js'
import { profileOf, sameProfile } from '../core/color-profile.js'
import { rawJobs } from './raw-jobs.js'
import { rawLayout } from './raw-view.js'
import { tools, looks, cameraSummary } from './raw-controls.js'
import { applyLook, applyPreset, restore, rawEntry, remember, turnCamera, newMask } from './raw-state.js'
import { bindRawControls } from './raw-bind.js'
import { rawPreview, histogram } from './raw-preview.js'

const baseName = (name) => name.replace(/\.[^.]+$/, '')
const encoder = new TextEncoder()
const MB = 1024 * 1024
const fullCrop = [0, 0, 1, 1]
const legacyLimits = (w, h) => w * h > 40000000 || w > 16384 || h > 16384
function profileKey(doc) {
  const id = Object.keys(rawProfiles).find(
    (k) => doc.profile && sameProfile(profileOf(rawProfileId(k)), doc.profile),
  )
  check(id || !doc.profile, '请另开 RAW，转换到目标颜色空间后置入')
  return id || 'srgb'
}
function mini(canvas, pixels) {
  if (!canvas) return
  const el = document.createElement('canvas')
  el.width = pixels.width
  el.height = pixels.height
  el.getContext('2d').putImageData(new ImageData(pixels.data, el.width, el.height), 0, 0)
  const k = Math.min(canvas.width / el.width, canvas.height / el.height),
    w = el.width * k,
    h = el.height * k
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(el, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
}
function prepared(entry, mode, defaults) {
  let settings = { ...entry.o }
  if (['smart', 'edit'].includes(mode)) {
    const { depth, profile } = defaults
    settings = { ...settings, depth, profile, embedOriginal: true }
  }
  if (mode === 'place') settings.embedOriginal = false
  return rawSettings(settings)
}
// A session owns its worker and is modal. Nothing is written to the parent
// until a full-resolution render passes validation and the job is accepted.
export function rawPanel(files, host, context = {}) {
  const { original, mode = 'open', id, instance = false } = context
  check(files.length || original, '请选择相机文件')
  check(!document.querySelector('dialog[open]'), '请先完成当前窗口的操作')
  const tab = host.tab(),
    doc = tab?.doc,
    locked = mode === 'edit' || mode === 'smart'
  if (locked) check(doc.mode === 'RGB', '请先打开 RAW，转换到目标颜色模式后置入')
  const defaults = locked ? { depth: doc.depth, profile: profileKey(doc), embedOriginal: true } : {}
  const entries = original
    ? [rawEntry(null, original, defaults)]
    : files.map((file) => rawEntry(file, null, defaults))
  entries.forEach((entry) => remember(entry, 'open'))
  const jobs = rawJobs()
  const s = {
    index: 0,
    mode: 'edit',
    mask: -1,
    radius: 12,
    flow: 100,
    erase: false,
    overlay: true,
    channel: 'composite',
    mix: 'hue',
    zone: 'shadows',
    ratio: 'free',
    sections: new Set(['light', 'color']),
    compare: false,
    split: 0.5,
    hand: false,
    shadows: false,
    highlights: false,
    busy: false,
    space: false,
    fine: false,
    picker: false,
  }
  let closed = false,
    revision = 0,
    timer,
    ready = false,
    lastResult,
    profileCounter = 0
  const root = document.createElement('dialog')
  root.id = 'rawEditor'
  root.setAttribute('aria-label', '相机 RAW')
  root.innerHTML = rawLayout(entries, mode)
  document.body.append(root)
  const $ = (selector) => root.querySelector(selector),
    $$ = (selector) => root.querySelectorAll(selector)
  const entry = () => entries[s.index]
  const chosen = () => entries.filter((e) => e.selected)
  const selected = () => (chosen().length ? chosen() : [entry()])
  const api = { entry, entries, refresh, message, change, preview, dimensions, sample, action }
  const view = (api.view = rawPreview(root, s, api))
  const rebuild = bindRawControls(root, s, api)
  if (locked) $('#rawProfile').disabled = $('#rawDepth').disabled = true
  if ($('#rawScope')) $('#rawScope').value = instance ? 'instance' : 'all'
  function message(text = '', warning = true) {
    $('#rawStatus').textContent = text
    $('#rawStatus').classList.toggle('warn', warning)
  }
  function busy(text = '') {
    $('#rawBusy').hidden = !text
    $('#rawBusy').textContent = text
  }
  function dimensions() {
    const e = entry(),
      info = e.info
    if (!info) return
    const result = lastResult?.pixels.target
    const size = s.mode === 'crop' || !result ? rawDimensions(info, e.o) : result
    $('#rawSize').textContent =
      size.width + ' × ' + size.height + ' px' + (lastResult?.scaled ? '  ·  快速预览' : '')
    if (legacyLimits(size.width, size.height)) message('超出当前画布上限，请在下方设置较短的输出长边或裁剪')
  }
  function refresh() {
    const e = entry(),
      count = selected().length
    $('#rawName').textContent = e.filename
    $('#rawModel').textContent = e.info?.camera || e.info?.model || ''
    $('#rawReadout').textContent = cameraSummary(e.info)
    $('#rawOpen').disabled = s.busy || !ready
    $('#rawOpen').textContent = s.busy
      ? '正在显影…'
      : mode === 'edit'
        ? '更新对象'
        : mode === 'smart'
          ? '置入智能对象'
          : mode === 'place'
            ? '置入图片'
            : count > 1
              ? '打开 ' + count + ' 张'
              : e.o.embedOriginal
                ? '打开为对象'
                : '打开图像'
    $('[data-raw="undo"]').disabled = e.cursor <= 0
    $('[data-raw="redo"]').disabled = e.cursor >= e.log.length - 1
    for (const el of $$('[data-file]')) {
      const i = +el.dataset.file
      el.classList.toggle('active', i === s.index)
      el.querySelector('input').checked = entries[i].selected
    }
    for (const key of ['picker', 'compare', 'hand', 'shadows', 'highlights'])
      $('[data-raw="' + key + '"]').setAttribute('aria-pressed', s[key] ? 'true' : 'false')
    for (const key in tools)
      $('[data-raw="mode:' + key + '"]').setAttribute('aria-pressed', s.mode === key ? 'true' : 'false')
    dimensions()
  }
  function notice() {
    const e = entry()
    if (e.original?.modified)
      return message('此 PSB 的像素或图层已被修改。更新对象会覆盖这些修改，可先从「信息」提取原稿。')
    if (e.note) return message(e.note)
    if (s.picker) return message('在照片上点选中性灰区域，取样范围为 5 × 5 个传感器解码像素。', false)
    if (e.o.embedOriginal)
      return message(
        '将嵌入相机原稿及其元数据，可能包含定位。Photoshop 中显示为已显影的 PSB 智能对象。',
        false,
      )
    if (s.mode === 'mask') return message('画笔支持按住 ⌥ 擦除。O 切换蒙版叠加，方括号调整笔刷大小。', false)
    if (s.mode === 'crop') return message('裁剪区域以外的照片仍保留在原稿中。', false)
    if (lastResult?.warnings?.length) return message('解码提示可在「信息」中查看。')
    message('双击切换缩放　·　空格拖动　·　\\ 对比　·　J 剪切警告　·　⌘Z 撤销', false)
  }
  async function ensure(e) {
    if (e.bytes) return
    check(e.file.size > 0 && e.file.size <= 512 * MB, '文件为空或超过 512 MiB')
    e.loading ??= e.file.arrayBuffer().then((buf) => new Uint8Array(buf))
    try {
      e.bytes = await e.loading
    } finally {
      delete e.loading
    }
  }
  function request(e, kind, extra = {}) {
    return jobs.run(e, {
      kind,
      sourceId: entries.indexOf(e) + 1,
      profileId: e.profileId,
      settings: e.o,
      fine: s.fine,
      ...extra,
    })
  }
  function fail(error) {
    if (closed) return
    root.setAttribute('aria-busy', 'false')
    message(error.message || String(error))
    busy()
  }
  function cancelPreview() {
    ++revision
    clearTimeout(timer)
  }
  function preview(delay = 36) {
    if (closed || s.busy) return
    cancelPreview()
    const version = revision,
      e = entry()
    root.setAttribute('aria-busy', 'true')
    timer = setTimeout(async () => {
      const valid = () => !closed && revision === version && entry() === e
      try {
        await ensure(e)
        if (!valid()) return
        if (!ready) busy('正在读取传感器数据…')
        const options = prepared(e, mode, defaults)
        if (s.mode === 'crop') options.crop = fullCrop
        const size = Math.round(
          Math.min(s.fine ? 3072 : 1536, Math.max(750, $('#rawStage').clientWidth * (s.fine ? 2 : 1.2))),
        )
        const result = await request(e, 'preview', {
          size,
          settings: options,
          mask: s.mode === 'mask' ? s.mask : -1,
          before: s.compare,
        })
        if (!valid() || !result) return
        ready = true
        lastResult = result
        const first = !e.info
        e.info = result.info
        e.kelvin = result.kelvin
        e.warnings = result.warnings
        if (first || s.mode === 'info') rebuild()
        view.update(result)
        histogram($('#rawHistogram'), result.pixels)
        if ($('#rawKelvin')) $('#rawKelvin').placeholder = '约 ' + e.kelvin
        const { shadow, highlight, autoEV } = result.pixels
        $('[data-raw="shadows"]').title = '阴影剪切 ' + shadow + ' px'
        $('[data-raw="highlights"]').title = '高光剪切 ' + highlight + ' px'
        if ($('[data-raw="auto"]')) $('[data-raw="auto"]').title = '自动曝光 ' + autoEV.toFixed(2) + ' EV'
        mini($('[data-file="' + s.index + '"] canvas'), result.pixels)
        root.setAttribute('aria-busy', 'false')
        busy()
        notice()
        refresh()
      } catch (err) {
        if (valid()) {
          ready = false
          refresh()
          fail(err)
        }
      }
    }, delay)
  }
  function change(key, end) {
    const e = entry()
    try {
      remember(e, key, end)
      e.note = ''
      refresh()
      preview(end ? 0 : 45)
    } catch (error) {
      fail(error)
    }
  }
  function commit(key) {
    remember(entry(), key, true)
    rebuild()
    view.guides()
    preview(0)
  }
  async function sample(point, kind) {
    const e = entry(),
      i = s.mask
    try {
      await ensure(e)
      const settings = { ...e.o }
      if (s.mode === 'crop') settings.crop = fullCrop
      const result = await request(e, kind, { settings, point, size: 800 })
      if (e !== entry() || closed || s.busy) return
      if (kind === 'neutral') {
        Object.assign(e.o, result.correction)
        s.picker = false
        s.mode = 'edit'
        s.sections.add('color')
      } else if (e.o.masks[i]?.type === 'color') e.o.masks[i].color = result.color
      commit('sample')
    } catch (error) {
      fail(error)
    }
  }
  function switchFile(index) {
    if (s.index === index) return
    cancelPreview()
    const old = entry()
    if (!old.original && !old.loading) delete old.bytes
    s.index = index
    s.mask = -1
    s.picker = false
    s.ratio = 'free'
    ready = false
    lastResult = null
    view.resize('fit')
    view.update(null)
    $('#rawHistogram').getContext('2d').clearRect(0, 0, 640, 180)
    $('#rawSize').textContent = ''
    busy('读取原稿…')
    notice()
    rebuild(true)
    preview(0)
    $('[data-file="' + index + '"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function setMode(value) {
    if (value === 'crop' && lastResult) {
      const { o } = entry(),
        { fullWidth: w, fullHeight: h } = lastResult.pixels.target
      o.masks = o.masks.map((m) => anchorMask(m, o.crop, w, h))
    }
    s.mode = value
    s.hand = false
    s.picker = false
    if (value === 'crop') s.compare = false
    rebuild(true)
    view.guides()
    notice()
    preview(0)
  }
  function inputFile(kind) {
    const picker = $('#rawPicker')
    picker.value = ''
    picker.accept = kind === 'loadXmp' ? '.xmp' : kind === 'loadJson' ? '.json' : '.dcp'
    const e = entry()
    picker.onchange = async () => {
      try {
        const file = picker.files[0]
        if (!file) return
        check(file.size > 0 && file.size <= (kind === 'dcp' ? 32 : 4) * MB, '文件为空或体积过大')
        const data = new Uint8Array(await file.arrayBuffer())
        if (closed || entry() !== e || s.busy) return
        if (kind === 'dcp') {
          e.dcp = data
          e.dcpName = file.name
          e.profileId = ++profileCounter
        } else if (kind === 'loadXmp') preset(e, readRawXmp(data))
        else preset(e, { settings: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) })
        commit(kind)
      } catch (err) {
        fail(err)
      }
    }
    picker.click()
  }
  function preset(e, result) {
    applyPreset(e, result.settings)
    if (locked) Object.assign(e.o, defaults)
    e.note = result.ignored?.length ? 'XMP 未应用的字段有 ' + result.ignored.slice(0, 12).join('、') : ''
  }
  async function action(key) {
    if (closed) return
    if (key === 'close' || key === 'cancel') return root.close()
    if (s.busy) return
    const e = entry(),
      o = e.o
    try {
      if (key === 'apply') return await accept()
      if (['actual', 'fit', 'minus', 'plus'].includes(key))
        return view.resize(key === 'minus' ? 0.8 : key === 'plus' ? 1.25 : key)
      if (key.startsWith('mode:')) return setMode(key.slice(5))
      if (key.startsWith('switch:')) return switchFile(+key.slice(7))
      if (key === 'all') {
        const all = chosen().length === entries.length
        entries.forEach((q) => (q.selected = !all || q === e))
        refresh()
        return
      }
      if (key === 'sync') {
        const targets = chosen().filter((q) => q !== e)
        check(targets.length, '请勾选至少一张其他照片')
        for (const t of targets) {
          t.o = structuredClone(o)
          t.dcp = e.dcp
          t.dcpName = e.dcpName
          t.profileId = e.profileId
          remember(t, key, true)
          const canvas = $('[data-file="' + entries.indexOf(t) + '"] canvas')
          canvas?.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
        }
        return message('已同步到 ' + targets.length + ' 张照片，可逐张撤销。', false)
      }
      if (['picker', 'hand', 'compare', 'shadows', 'highlights', 'both', 'overlay'].includes(key)) {
        if (key === 'both') s.shadows = s.highlights = !(s.shadows && s.highlights)
        else s[key] = !s[key]
        if (key === 'picker') s.hand = false
        if (key === 'hand') s.picker = false
        if (key === 'compare') preview(0)
        if (key === 'overlay') rebuild()
        refresh()
        notice()
        view.render()
        return
      }
      if (key === 'fitCrop') return view.fitCrop()
      if (key === 'cropEnd') return setMode('edit')
      if (key === 'undo' || key === 'redo' || key === 'reset') {
        if (key === 'reset') {
          const before = e.log[0]
          e.o = rawSettings(JSON.parse(before.json))
          e.dcp = before.dcp
          e.dcpName = before.dcpName
          e.profileId = before.profileId
          remember(e, key, true)
        } else restore(e, e.cursor + (key === 'undo' ? -1 : 1))
        s.mask = -1
        s.ratio = 'free'
        e.note = ''
        rebuild()
        preview(0)
        return
      }
      const name = baseName(e.filename),
        download = host.download
      if (key === 'saveXmp') return await download(name + '.xmp', writeRawXmp(o), 'application/rdf+xml')
      if (key === 'saveJson')
        return await download(
          name + '.json',
          encoder.encode(JSON.stringify(rawChanges(o), null, 2)),
          'application/json',
        )
      if (key === 'original') return await download(e.filename, e.original.bytes, 'application/octet-stream')
      if (key === 'saveDcp') return await download(name + '.dcp', e.dcp, 'application/octet-stream')
      if (['dcp', 'loadJson', 'loadXmp'].includes(key)) return inputFile(key)
      e.note = ''
      if (key === 'embeddedXmp') {
        await ensure(e)
        const { xmp } = await request(e, 'xmp')
        if (closed || entry() !== e) return
        check(xmp, '相机文件没有可读的内嵌 XMP')
        preset(e, readRawXmp(xmp))
      } else if (key === 'noDcp') {
        e.dcp = e.dcpName = undefined
        e.profileId = ++profileCounter
      } else if (key === 'auto') o.autoExposure = !o.autoExposure
      else if (key === 'mono') o.tone = o.tone === 'mono' ? 'standard' : 'mono'
      else if (key === 'clearCurve') delete o.curves[s.channel]
      else if (key.startsWith('look:')) e.o = applyLook(o, looks[key.slice(5)][1])
      else if (['left', 'right', 'flipX', 'flipY'].includes(key)) {
        turnCamera(o, key)
        s.ratio = 'free'
      } else if (key === 'clearCrop') {
        Object.assign(o, {
          rotation: 0,
          angle: 0,
          flipX: false,
          flipY: false,
          vertical: 0,
          horizontal: 0,
          distortion: 0,
          scale: 100,
          crop: [...fullCrop],
        })
        s.ratio = 'free'
      } else if (key.startsWith('add:') || key === 'copyMask') {
        check(o.masks.length < 32, '每张照片最多支持 32 个显影蒙版')
        const { fullWidth: w, fullHeight: h } = lastResult?.pixels.target || { fullWidth: 1, fullHeight: 1 }
        o.masks.push(
          key === 'copyMask'
            ? structuredClone(o.masks[s.mask])
            : anchorMask(newMask(key.slice(4)), o.crop, w, h),
        )
        s.mask = o.masks.length - 1
        s.overlay = true
        s.picker = false
        s.hand = false
      } else if (key === 'deleteMask') o.masks.splice(s.mask, 1)
      else if (key === 'clearBrush') o.masks[s.mask].strokes = []
      else return
      commit(key)
    } catch (err) {
      fail(err)
    }
  }
  async function accept() {
    if (!ready) return
    if (
      mode === 'edit' &&
      original?.modified &&
      !window.confirm('该智能对象已在显影后被修改。确认用重新显影的结果替换这些修改吗？')
    )
      return
    cancelPreview()
    const list = selected()
    if (mode !== 'open') check(list.length === 1, '置入或重新显影时请选择一个文件')
    const staged = []
    let footprint = 0
    s.busy = true
    root.classList.add('busy')
    refresh()
    try {
      for (const [index, e] of list.entries()) {
        busy('完整显影  ' + (index + 1) + ' / ' + list.length + '　' + e.filename)
        await ensure(e)
        if (closed) return
        const settings = prepared(e, mode, defaults)
        const { pixels } = await request(e, 'final', { settings })
        if (closed) return
        footprint +=
          pixels.data.byteLength +
          pixels.width * pixels.height * 4 +
          (settings.embedOriginal
            ? (pixels.width * pixels.height * 3 * settings.depth) / 8 + e.bytes.length
            : 0)
        check(footprint <= 1100 * MB, '所选文件占用较大，请缩小长边或分批打开。')
        if (mode === 'edit') {
          const op = updateDeveloped(
            doc,
            id,
            pixels,
            settings,
            { ...original, dcp: e.dcp },
            $('#rawScope').value,
            true,
          )
          staged.push({ op, label: '重新显影 RAW' })
        } else if (mode === 'smart') {
          const material = rawMaterial(pixels, settings, e)
          staged.push({ op: { op: 'placeSmart', ...material }, label: '置入 RAW 智能对象' })
        } else {
          const result = developedDocument(pixels, settings, e)
          if (mode === 'place')
            staged.push({
              op: {
                op: 'image',
                canvas: displayCanvas(result, result.layers[0].canvas),
                name: baseName(e.filename),
              },
              label: '置入显影图像',
            })
          else staged.push({ result, name: baseName(e.filename) + '.psd' })
        }
        if (e !== entry()) delete e.bytes
      }
      if (closed) return
      check(tab === host.tab() && tab.doc === doc, '活动文档已变更，请重新打开相机文件')
      for (const item of staged) {
        if (item.op) host.apply(item.op, item.label)
        else host.newTab(item.result, item.name, undefined, '显影相机原稿', true)
      }
      root.close()
    } finally {
      if (!closed) {
        s.busy = false
        root.classList.remove('busy')
        busy()
        refresh()
      }
    }
  }
  root.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-raw]')
    if (button) action(button.dataset.raw)
  })
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault()
      e.target.blur()
      return
    }
    if (['INPUT', 'SELECT'].includes(e.target.tagName)) return
    const key = e.key.toLowerCase()
    const tool = Object.keys(tools).find((id) => tools[id][2].toLowerCase() === key)
    if ((e.metaKey || e.ctrlKey) && key !== 'z') return
    const command =
      e.metaKey || e.ctrlKey
        ? e.shiftKey
          ? 'redo'
          : 'undo'
        : tool
          ? 'mode:' + tool
          : {
              i: 'picker',
              h: 'hand',
              '\\': 'compare',
              o: 'overlay',
              j: 'both',
              '+': 'plus',
              '=': 'plus',
              '-': 'minus',
              0: 'fit',
              1: 'actual',
              enter: s.mode === 'crop' ? 'cropEnd' : 'apply',
              arrowright: 'next',
              arrowleft: 'prev',
              ' ': 'space',
              '[': 'smaller',
              ']': 'larger',
              b: 'brush',
            }[key]
    if (!command) return
    e.preventDefault()
    e.stopPropagation()
    if (s.busy) return
    if (command === 'space') s.space = true
    else if (command === 'prev' || command === 'next')
      switchFile((s.index + entries.length + (command === 'next' ? 1 : -1)) % entries.length)
    else if (command === 'smaller' || command === 'larger') {
      s.radius = Math.min(100, Math.max(1, s.radius + (command === 'smaller' ? -2 : 2)))
      rebuild()
      view.guides()
    } else if (command === 'brush') {
      setMode('mask')
      if (entry().o.masks[s.mask]?.type !== 'brush') action('add:brush')
    } else action(command)
  })
  root.addEventListener('keyup', (e) => {
    if (e.key === ' ') s.space = false
  })
  root.showModal()
  root.tabIndex = -1
  root.focus()
  rebuild(true)
  notice()
  preview(0)
  return new Promise((resolve) => {
    root.addEventListener(
      'close',
      () => {
        closed = true
        cancelPreview()
        jobs.close()
        view.close()
        root.remove()
        resolve()
      },
      { once: true },
    )
  })
}
