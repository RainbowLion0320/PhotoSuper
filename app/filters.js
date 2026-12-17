import { applyOperation, locate, snapshot, renderDocument } from '../core/document.js'
import { filterMaskPreview } from '../core/filter-mask.js'
import { check } from '../core/surface.js'
import { mapData } from '../core/distort.js'
import { liquidEditor } from './liquid-editor.js'
import { filterCanvas, decodeMaterial } from '../core/smart-contents.js'
import { filterCatalog, filterGroups, filterTypes, filterValues } from '../core/filter-catalog.js'
import { blendNames } from '../core/blend.js'
import { hexColor } from '../core/colors.js'
import { icon } from './icons.js'
import { btn, options, escape } from './ui.js'
import { decodeEmbedded } from './smart-tools.js'

const choiceLabels = {
  'stretch to fit': '伸展以适合',
  tile: '拼贴',
  spin: '旋转',
  zoom: '缩放',
  draft: '草图',
  good: '好',
  best: '最好',
  low: '低',
  medium: '中',
  high: '高',
  normal: '正常',
  'edge only': '仅限边缘',
  'overlay edge': '叠加边缘',
  'gaussian blur': '高斯模糊',
  'lens blur': '镜头模糊',
  'motion blur': '动感模糊',
  uniform: '平均分布',
  gaussian: '高斯分布',
  'rectangular to polar': '平面坐标到极坐标',
  'polar to rectangular': '极坐标到平面坐标',
  small: '小',
  large: '大',
  'horizontal only': '仅水平',
  'vertical only': '仅垂直',
  sine: '正弦',
  triangle: '三角形',
  square: '方形',
  'wrap around': '折回',
  'repeat edge pixels': '重复边缘像素',
  'set to transparent': '设为透明',
  'around center': '围绕中心',
  'out from center': '从中心向外',
  'pond ripples': '水池波纹',
  'fine dots': '精细点',
  'medium dots': '中等点',
  'grainy dots': '粒状点',
  'coarse dots': '粗点',
  'short lines': '短线',
  'medium lines': '中线',
  'long lines': '长线',
  'short strokes': '短描边',
  'medium strokes': '中描边',
  'long strokes': '长描边',
  'darken only': '仅变暗',
  'lighten only': '仅变亮',
  anisotropic: '各向异性',
  blocks: '块',
  pyramids: '金字塔',
  random: '随机',
  'level-based': '基于色阶',
  'background color': '背景色',
  'foreground color': '前景色',
  'inverse image': '反相图像',
  'unaltered image': '未改变的图像',
  lower: '较低',
  upper: '较高',
  wind: '风',
  blast: '飓风',
  stagger: '大风',
  left: '左',
  right: '右',
  'odd lines': '奇数线',
  'even lines': '偶数线',
  duplication: '复制',
  interpolation: '插值',
  rgb: 'RGB',
  hsb: 'HSB',
  hsl: 'HSL',
  '50-300mm zoom': '50–300 mm 变焦',
  '32mm prime': '32 mm 定焦',
  '105mm prime': '105 mm 定焦',
  'movie prime': '电影镜头',
}
const usesColors = new Set(['clouds', 'difference clouds', 'fibers', 'tiles', 'pointillize'])
const approx = '本地效果为近似预览，PSD 将保留可编辑参数。'
const titleFor = (item) => filterCatalog[item.type]?.label || item.name || item.type
const optionHtml = (kind) =>
  filterGroups
    .map(
      (g) =>
        `<optgroup label="${g}">${options(Object.fromEntries(filterTypes.filter((k) => filterCatalog[k].group === g).map((k) => [k, filterCatalog[k].label])), kind)}</optgroup>`,
    )
    .join('')
function control(key, m, v) {
  const attr = `data-opt="${key}" name="${key}" aria-label="${m.label}"`
  if (m.boolean)
    return `<label class="fxBool"><input type="checkbox" ${attr} ${v ? 'checked' : ''}>${m.label}</label>`
  if (m.choices) {
    const labels = Object.fromEntries(m.choices.map((k) => [k, choiceLabels[k] || k]))
    return `<label class="fxPair"><span>${m.label}</span><select ${attr}>${options(labels, v)}</select></label>`
  }
  if (m.kind === 'matrix') {
    return `<fieldset class="fxMatrix"><legend>${m.label}</legend>${v.map((v, i) => `<input type="number" data-cell="${i}" min="-999" max="999" value="${+v}" aria-label="系数 ${i + 1}">`).join('')}</fieldset>`
  }
  if (m.kind)
    return `<label class="fxPoints"><span>${m.label}</span><input ${attr} value="${escape(JSON.stringify(v))}" spellcheck="false"></label>`
  const units = m.percent
    ? '%'
    : m.pixels
      ? 'px'
      : m.unit || (['angle', 'lightDirection'].includes(key) ? '°' : '')
  const attrs = `min="${m.min}" max="${m.max}" step="${m.step}" value="${+v}"`
  if (key === 'randomSeed')
    return `<div class="fxSeed"><label><span>${m.label}</span><input ${attr} type="number" ${attrs}></label>
      ${btn('randomize', 'Shuffle', '换一个随机种子')}</div>`
  return `<div class="fxSlider"><label><span>${m.label}</span><input ${attr} type="number" ${attrs}><small>${units}</small></label><input aria-label="${m.label}滑块" type="range" data-sync="${key}" ${attrs}></div>`
}
const styleActions = (label, enabled, index, count) =>
  btn('toggle', enabled ? 'Eye' : 'EyeOff', enabled ? '隐藏' + label : '显示' + label, '', 14) +
  `<button class="fxName" data-action="edit">${escape(label)}</button>` +
  (index == null
    ? btn('add', 'Plus', '添加智能滤镜') + btn('clear', 'Trash2', '清除全部智能滤镜')
    : btn('up', 'ArrowUp', '上移滤镜', '', 14, index === 0 ? 'disabled' : '') +
      btn('down', 'ArrowDown', '下移滤镜', '', 14, index === count - 1 ? 'disabled' : '') +
      btn('duplicate', 'Copy', '复制滤镜', '', 14) +
      btn('remove', 'Trash2', '删除滤镜', '', 14))
function stackLine(id, label, enabled, index, count) {
  const content = styleActions(label, enabled, index, count).replaceAll(
    'data-action="',
    'data-action="fx-stack:' + id + ':' + (index ?? '') + ':',
  )
  return `<div class="fxLine ${enabled ? '' : 'disabled'} ${index == null ? 'fxMain' : ''}" ${index != null ? 'draggable="true" data-fx="' + id + ':' + index + '"' : ''}>${content}</div>`
}
export function filterRows(layer, closed, level, tab, preview) {
  const f = layer.placedLayer?.filter
  if (!f?.list?.length) return ''
  let first = stackLine(layer.id, '智能滤镜', f.enabled, null, 0)
  let image = icon('SquareSplitVertical', 15)
  try {
    if (layer.filterPixels)
      image = preview(
        filterMaskPreview(layer.filterPixels),
        'filterThumb' +
          (tab.filterMaskId === layer.id ? ' painting' : '') +
          (f.maskEnabled === false ? ' off' : ''),
      )
  } catch {}
  const mask = btn('fx-stack:' + layer.id + '::mask', null, '绘制智能滤镜蒙版', image, 14, 'class="fxMask"')
  const toggle = btn(
    'fx-stack:' + layer.id + '::maskToggle',
    'SquareSplitVertical',
    f.maskEnabled === false ? '启用滤镜蒙版' : '停用滤镜蒙版',
    '',
    14,
  )
  first = first
    .replace('<button class="fxName"', mask + '<button class="fxName"')
    .replace('</div>', toggle + '</div>')
  const entries = f.list.map((item, i) => stackLine(layer.id, titleFor(item), item.enabled, i, f.list.length))
  return `<div class="fxList" style="padding-left:${14 * level}px">${first.replace('>智能滤镜<', '>' + icon(closed ? 'ChevronRight' : 'ChevronDown', 11) + '智能滤镜<')}${closed ? '' : entries.join('')}</div>`
}

export function filterTools(host) {
  let previous
  function remember(op) {
    const { kind, params, foreground, background, opacity, blendMode, meshData, displacement } = op
    if (kind) previous = { kind, params, foreground, background, opacity, blendMode, meshData, displacement }
  }
  async function run(key) {
    const tab = host.tab(),
      doc = tab.doc
    const assertOpen = () => check(tab === host.tab() && tab.doc === doc, '文档已经切换，请在原稿中重试')
    if (key.startsWith('fx-stack:')) {
      const [, ident, idx, action, target] = key.split(':'),
        id = +ident,
        index = idx === '' ? undefined : +idx
      const l = locate(doc, id).l,
        f = l.placedLayer?.filter
      check(f, '未找到智能滤镜')
      if (action === 'edit' && index == null) {
        const folded = (tab.foldedFilters ??= new Set())
        if (folded.has(id)) folded.delete(id)
        else folded.add(id)
        host.layers()
        return
      }
      if (action === 'mask') {
        if (!l.filterInput) await filterCanvas(doc, l, decodeEmbedded)
        assertOpen()
        host.select(id, false, 'filter')
        return host.layers()
      }
      if (tab.id !== id) host.select(id)
      if (action === 'edit' || action === 'add')
        return panel(tab, l, action === 'edit' ? f.list[index].type : 'gaussian blur', index, assertOpen)
      const canvas = await filterCanvas(doc, l, decodeEmbedded)
      assertOpen()
      let op = { op: 'smartFilter', id, canvas, action, index }
      if (action === 'move' || action === 'up' || action === 'down')
        op = { ...op, action: 'move', to: action === 'move' ? +target : index + (action === 'up' ? -1 : 1) }
      if (action === 'toggle')
        op = {
          ...op,
          action: index == null ? 'stack' : 'update',
          enabled: index == null ? !f.enabled : !f.list[index].enabled,
        }
      if (action === 'copyFrom') op.from = +target
      if (action === 'maskToggle') op = { ...op, action: 'stack', maskEnabled: f.maskEnabled === false }
      host.apply(
        op,
        {
          clear: '清除智能滤镜',
          duplicate: '复制智能滤镜',
          remove: '删除智能滤镜',
          toggle: '切换智能滤镜',
          copyFrom: '复制智能滤镜组',
          maskToggle: '切换滤镜蒙版',
        }[action] || '移动智能滤镜',
      )
      return
    }
    const l = host.active()
    if (key === 'fx-repeat') {
      check(previous, '请先应用一次滤镜')
      const { kind } = previous
      const options = { id: l.id, ...previous }
      if (l.placedLayer) {
        options.op = 'smartFilter'
        options.canvas = await filterCanvas(doc, l, decodeEmbedded)
        assertOpen()
      } else {
        options.op = 'pixelFilter'
        options.selection = tab.selection
      }
      host.apply(options, filterCatalog[kind].label)
      return
    }
    return panel(tab, l, key.slice(3), undefined, assertOpen)
  }
  async function panel(tab, l, kind, index, assertOpen) {
    const d = tab.doc,
      id = l.id,
      smart = !!l.placedLayer,
      editing = index != null
    const old = editing ? l.placedLayer.filter.list[index] : null
    check(!l.locked, '当前图层已锁定')
    check(old || Object.hasOwn(filterCatalog, kind), '没有此滤镜')
    const canvas = smart ? await filterCanvas(d, l, decodeEmbedded) : null
    assertOpen()
    if (kind === 'liquify') return liquidEditor({ host, tab, l, canvas, index, assertOpen, remember })
    const original = renderDocument(d)
    const box = document.createElement('dialog')
    box.className = 'fxDialog'
    box.setAttribute('aria-label', editing ? '编辑智能滤镜' : '滤镜')
    box.innerHTML = `<div class="fxHead">${icon('SlidersHorizontal', 17)}<b>${editing ? '编辑智能滤镜' : '滤镜'}</b><span class="fxSub">${escape(l.name)}</span>
    <span class="grow"></span><label><input name="view" type="checkbox" checked>预览</label>${btn('close', 'X', '关闭')}</div>
    <div class="fxWork"><div class="fxLeft"><div class="fxCompare"><canvas></canvas><div class="fxDivider" hidden><span>↔</span></div>
    <div class="fxTag" hidden>原图</div><div class="fxTag after" hidden>预览</div></div>
    <div class="fxBar">
    ${btn('out', 'Minus', '缩小预览')}<button data-action="fit" title="适合预览窗口"></button>${btn('in', 'Plus', '放大预览')}<button data-action="actual">100%</button>
    <span class="grow"></span><button data-action="split" aria-pressed="false">${icon('SquareSplitVertical', 15)}对照</button>
    </div></div>
    <div class="fxRight">
    <div class="fxTitle">
    ${old ? `<strong>${escape(titleFor(old))}</strong>` : `<select name="kind" aria-label="滤镜类型">${optionHtml(kind)}</select>`}
    <p class="fxCompatibility" role="note" hidden></p></div>
    <div class="fxScroll"><div class="fxSettings"></div>
    <div class="fxOptions">
     <label class="fxPair">混合模式<select name="mode">${options(blendNames, old?.blendMode || 'normal')}</select></label>
     ${control('fxopacity', { label: '不透明度', min: 0, max: 100, step: 0.1, percent: true }, Math.round((old?.opacity ?? 1) * 1000) / 10)}
     <label class="fxBool" ${smart || l.type !== 'pixel' || d.fixedChannels ? 'hidden' : ''}><input type="checkbox" name="convert">转为智能对象并保留滤镜</label>
     ${old ? `<label class="fxBool"><input name="enabled" type="checkbox" ${old.enabled ? 'checked' : ''}>显示此滤镜</label>` : ''}
    </div><p class="fxInfo"></p></div>
    <div class="fxConfirm">${btn('reset', 'RotateCcw', '重置参数', '重置', 14)}<div class="grow"></div>
    <button data-action="close">取消</button><button data-action="apply" class="primary" disabled>确定</button></div>
    </div></div><div role="status"></div>`
    const q = (s) => box.querySelector(s),
      find = (k) => q('[name="' + k + '"]'),
      action = (k) => q('[data-action="' + k + '"]')
    const board = q('.fxCompare'),
      view = q('canvas'),
      divider = q('.fxDivider'),
      status = q('[role=status]')
    const ctx = view.getContext('2d')
    let balance = 0.5,
      split = false,
      drag,
      zoom = 0,
      offsetX = 0,
      offsetY = 0,
      compare = false,
      last,
      ready,
      pending,
      definition,
      initial,
      reset = false,
      displacement = old?.displacement,
      reading = 0
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
    const activeSmart = () => smart || l.type !== 'pixel' || find('convert').checked
    function draw() {
      const w = board.clientWidth,
        h = board.clientHeight,
        ratio = window.devicePixelRatio || 1
      if (!w || !h) return
      const k = zoom || Math.min(w / d.width, h / d.height)
      const width = k * d.width,
        height = k * d.height
      offsetX = clamp(offsetX, -Math.max(0, (width - w) / 2), Math.max(0, (width - w) / 2))
      offsetY = clamp(offsetY, -Math.max(0, (height - h) / 2), Math.max(0, (height - h) / 2))
      const x = (w - width) * 0.5 + offsetX,
        y = (h - height) * 0.5 + offsetY
      view.width = Math.round(w * ratio)
      view.height = Math.round(h * ratio)
      ctx.scale(ratio, ratio)
      ctx.imageSmoothingEnabled = k < 3
      ctx.imageSmoothingQuality = 'high'
      const preview = last && !compare && find('view').checked
      const both = preview && split
      divider.hidden = !both
      divider.style.left = balance * 100 + '%'
      for (const el of box.querySelectorAll('.fxTag')) el.hidden = !both
      action('fit').textContent = Math.round(k * 100) + '%'
      ctx.fillStyle = '#191a1c'
      ctx.fillRect(0, 0, w, h)
      ctx.clearRect(x, y, width, height)
      if (both) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, w * balance, h)
        ctx.clip()
        ctx.drawImage(original, x, y, width, height)
        ctx.restore()
        ctx.beginPath()
        ctx.rect(w * balance, 0, w, h)
        ctx.clip()
      }
      ctx.drawImage(preview ? last : original, x, y, width, height)
    }
    function setZoom(next) {
      zoom = next ? clamp(next, 0.02, 16) : 0
      draw()
    }
    const currentZoom = () => zoom || Math.min(board.clientWidth / d.width, board.clientHeight / d.height)
    function info() {
      if (kind === 'extrude') {
        const levels = find('depthMode').value === 'level-based'
        find('solidFrontFaces').disabled = find('type').value === 'pyramids'
        find('randomSeed').disabled = levels
        action('randomize').disabled = levels
      }
      const warning = activeSmart() && d.depth > 8 && definition?.compatibility
      const hint = q('.fxCompatibility')
      hint.hidden = !warning
      hint.textContent = warning || ''
      q('.fxInfo').textContent = activeSmart()
        ? (tab.selection && !editing
            ? smart && l.placedLayer.filter
              ? '沿用现有滤镜组的蒙版。'
              : '选区将用作智能滤镜蒙版。'
            : '可在图层面板继续调整。') + approx
        : tab.selection
          ? '仅修改选区内的像素。'
          : '直接修改像素。按住预览图可查看原图。'
    }
    function setup(defaults = false) {
      reset = defaults
      definition = filterCatalog[kind]
      initial = filterValues(old && !defaults ? old : { type: kind }, true)
      const params = definition?.params || {}
      let html = Object.entries(params)
        .map(([k, m]) => control(k, m, initial[k]))
        .join('')
      if (usesColors.has(kind)) {
        const fg = old && !defaults ? hexColor(old.foregroundColor) : host.ink.fg,
          bg = old && !defaults ? hexColor(old.backgroundColor) : host.ink.bg
        html += `<div class="fxPair"><label>前景色<input type="color" name="foreground" value="${escape(fg)}"></label>
       <label>背景色<input type="color" name="background" value="${escape(bg)}"></label></div>`
      }
      if (kind === 'displace') {
        const name = displacement?.name || old?.filter?.displacementFile?.path
        html += `<div class="fxPlate">
         <input hidden name="plate" type="file" accept=".psd,.psb,.psdt,.pdd,.png,.jpg,.jpeg,.webp">
         <button data-action="plate">${icon('FolderOpen', 15)}${name ? '重新链接置换图' : '选择置换图'}</button>
         <span data-plate>${escape(name?.split(/[\\/]/).at(-1) || '尚未指定')}</span>
         <small>交给 Photoshop 继续调整时，请一并携带拼合后的 PSD 置换图。重新打开时需要手动链接。</small>
        </div>`
      }
      if (!html) html = `<p>${definition ? '此滤镜没有额外参数。' : '外部滤镜参数按原稿保留。'}</p>`
      if (definition?.usage) html += `<p>${escape(definition.usage)}</p>`
      q('.fxSettings').innerHTML = html
      q('.fxScroll').scrollTop = 0
      info()
    }
    function commands() {
      const params = {}
      const options = definition?.params || {}
      for (const [key, m] of Object.entries(options)) {
        const el = find(key)
        let value
        if (m.kind === 'matrix')
          value = Array.from(box.querySelectorAll('[data-cell]'), (c) => c.valueAsNumber)
        else if (m.kind) {
          try {
            value = JSON.parse(el.value)
          } catch {
            throw Error(m.label + '需要控制点数组，如 [[0,0],[255,255]]')
          }
        } else value = m.choices ? el.value : m.boolean ? el.checked : el.valueAsNumber
        if (
          el?.disabled &&
          el.type === 'number' &&
          (!Number.isInteger(value) || value < m.min || value > m.max)
        )
          value = initial[key]
        if (!editing || reset || JSON.stringify(value) !== JSON.stringify(initial[key])) params[key] = value
      }
      const opacity = find('fxopacity').valueAsNumber / 100,
        blendMode = find('mode').value
      const shared = { params }
      if (kind === 'displace' && displacement) shared.displacement = displacement
      if (!editing || reset || Math.abs(opacity - old.opacity) > 0.00051) shared.opacity = opacity
      if (!editing || reset || blendMode !== old.blendMode) shared.blendMode = blendMode
      if (usesColors.has(kind)) {
        for (const k of ['foreground', 'background'])
          if (!editing || reset || find(k).value !== hexColor(old[k + 'Color'])) shared[k] = find(k).value
      }
      if (editing)
        return [
          {
            op: 'smartFilter',
            action: 'update',
            id,
            index,
            canvas,
            enabled: find('enabled').checked,
            ...shared,
          },
        ]
      if (smart)
        return [
          {
            op: 'smartFilter',
            kind,
            id,
            canvas,
            selection: l.placedLayer.filter ? undefined : tab.selection,
            ...shared,
          },
        ]
      if (!activeSmart()) return [{ op: 'pixelFilter', id, kind, selection: tab.selection, ...shared }]
      const conversion = { op: 'convertSmart', id }
      return [conversion, { op: 'smartFilter', kind, selection: tab.selection, ...shared }]
    }
    function notify(message, error = false) {
      status.textContent = message
      status.classList.toggle('error', error)
    }
    function preview() {
      clearTimeout(pending)
      ready = null
      action('apply').disabled = true
      if (!box.open || reading) return
      try {
        const ops = commands(),
          copy = snapshot(d)
        let selected = id
        for (const op of ops) {
          if (op.id == null) op.id = selected
          selected = applyOperation(copy, op)
        }
        last = renderDocument(copy)
        ready = ops
        action('apply').disabled = false
        const unlinked = kind === 'displace' && !displacement && old?.filter?.displacementFile
        if (unlinked) notify('正在使用原稿缓存。调整置换参数前，请手动重新链接置换图。')
        else
          notify(
            (activeSmart() ? '智能滤镜' : '像素滤镜') +
              '　·　' +
              (definition?.label || titleFor(old)) +
              '　·　' +
              d.width +
              ' × ' +
              d.height +
              ' px',
          )
        draw()
      } catch (e) {
        notify(e.message, true)
      }
    }
    function schedule() {
      clearTimeout(pending)
      ready = null
      action('apply').disabled = true
      notify('正在更新预览…')
      pending = setTimeout(preview, 110)
    }
    function commit() {
      try {
        assertOpen()
        if (!ready) preview()
        if (!ready) return
        host.apply(
          ready,
          (editing ? '编辑' : '') +
            (activeSmart() ? '智能滤镜 · ' : '') +
            (definition?.label || titleFor(old)),
        )
        if (!editing) remember(ready.at(-1))
        box.close()
      } catch (e) {
        notify(e.message, true)
      }
    }
    box.oninput = (e) => {
      const el = e.target
      if (el.name === 'plate') return
      if (el.name === 'view') return draw()
      if (['convert', 'type', 'depthMode'].includes(el.name)) info()
      if (el.name === 'kind') {
        kind = el.value
        reading = 0
        if (kind === 'liquify') {
          box.close()
          return liquidEditor({ host, tab, l, canvas, index, assertOpen, remember })
        }
        setup()
      }
      if (el.dataset.sync) find(el.dataset.sync).value = el.value
      else if (el.type === 'number' && el.name && el.name !== 'randomSeed')
        q('[data-sync="' + el.name + '"]').value = el.value
      schedule()
    }
    box.onchange = async (e) => {
      const field = e.target,
        file = field.files?.[0]
      if (field.name !== 'plate' || !file) return
      const ticket = ++reading
      field.value = ''
      clearTimeout(pending)
      action('apply').disabled = true
      ready = null
      notify('正在读取置换图…')
      try {
        check(file.size <= 256 * 1024 * 1024, '置换图太大')
        const data = await decodeMaterial(new Uint8Array(await file.arrayBuffer()), file.name, decodeEmbedded)
        if (ticket !== reading || !box.open || !field.isConnected) return
        assertOpen()
        displacement = mapData(data.canvas, file.name)
        q('[data-plate]').textContent = file.name + ' · ' + data.canvas.width + ' × ' + data.canvas.height
        reading = 0
        schedule()
      } catch (e) {
        if (ticket === reading) {
          reading = 0
          notify(e.message, true)
        }
      }
    }
    box.onclick = (e) => {
      const a = e.target.closest('[data-action]')?.dataset.action
      if (a === 'plate') find('plate').click()
      if (a === 'randomize') {
        const seed = find('randomSeed')
        let next = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff
        if ((next & 65535) === (seed.valueAsNumber & 65535)) next ^= 257
        seed.value = next
        schedule()
      }
      if (a === 'apply') commit()
      if (a === 'close') box.close()
      if (a === 'reset') {
        reading = 0
        find('mode').value = 'normal'
        find('fxopacity').value = 100
        q('[data-sync=fxopacity]').value = 100
        setup(true)
        schedule()
      }
      if (a === 'split') {
        split = !split
        action('split').setAttribute('aria-pressed', String(split))
        draw()
      }
      if (a === 'actual') setZoom(1)
      if (a === 'fit') setZoom(0)
      if (a === 'in' || a === 'out') setZoom(currentZoom() * (a === 'in' ? 1.5 : 1 / 1.5))
    }
    box.onkeydown = (e) => {
      e.stopPropagation()
      if (e.key === 'Enter' && !e.isComposing && !e.target.matches('button,select')) {
        e.preventDefault()
        commit()
      }
    }
    board.onpointerdown = (e) => {
      board.setPointerCapture(e.pointerId)
      drag = {
        x: e.clientX,
        y: e.clientY,
        left: offsetX,
        top: offsetY,
        split: split && (e.target.closest('.fxDivider') || !zoom),
      }
      if (!split) compare = true
      board.onpointermove(e)
    }
    board.onpointermove = (e) => {
      if (!drag) return
      if (drag.split)
        balance = clamp((e.clientX - board.getBoundingClientRect().left) / board.clientWidth, 0.02, 0.98)
      else {
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y
        if (Math.abs(dx) + Math.abs(dy) > 4) compare = false
        offsetX = drag.left + dx
        offsetY = drag.top + dy
      }
      draw()
    }
    board.onpointerup = board.onpointercancel = () => {
      drag = null
      compare = false
      draw()
    }
    board.onwheel = (e) => {
      e.preventDefault()
      setZoom(currentZoom() * Math.exp(-clamp(e.deltaY, -120, 120) * 0.002))
    }
    const watcher = new ResizeObserver(draw)
    box.onclose = () => {
      clearTimeout(pending)
      watcher.disconnect()
      box.remove()
    }
    document.body.append(box)
    setup()
    box.showModal()
    watcher.observe(board)
    draw()
    schedule()
  }
  return { run }
}
