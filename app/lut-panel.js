import { lookupFormats, lookupLimit, embeddedLookup, readLookup } from '../core/lut.js'
import { lookupPresets, presetLookup } from '../core/lut-presets.js'
import { originalLookup } from '../core/lut-edit.js'
import { lookupChart } from '../core/lut-preview.js'
import { lutText } from '../core/lut-write.js'
import { check, surface } from '../core/surface.js'
import { renderDocument } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'
import { propertyPanel, readSetting, slider, toggle } from './styles-panel.js'
import { choose, options, field, escape, toast } from './ui.js'
import { keepLook, listLooks, readLook, removeLook } from './lut-shelf.js'

const sources = lookupFormats.map((x) => '.' + x).join(',')
const order = { rgb: 'RGB', bgr: 'BGR' }
const method = { linear: '三线性', tetrahedral: '四面体', nearest: '最近邻' }
const kinds = {
  cdl: 'ASC CDL',
  matrix: '矩阵',
  '3d': '三维',
  '1d': '一维',
  abstractProfile: '抽象配置文件',
  deviceLinkProfile: '设备链接',
}
function thumbSource(doc) {
  const src = displayCanvas(doc, renderDocument(doc))
  const canvas = surface(172, 94),
    ctx = canvas.getContext('2d')
  ctx.fillStyle = '#292b30'
  ctx.fillRect(0, 0, 172, 94)
  const s = Math.max(172 / src.width, 94 / src.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 86 - (src.width * s) / 2, 47 - (src.height * s) / 2, src.width * s, src.height * s)
  return ctx.getImageData(0, 0, 172, 94)
}
function thumb(source, id) {
  const c = surface(source.width, source.height),
    ctx = c.getContext('2d'),
    image = ctx.createImageData(c.width, c.height)
  const { bytes, name } = presetLookup(id),
    fn = readLookup(bytes, name).apply
  const v = [],
    s = source.data,
    d = image.data
  for (let i = 0; i < s.length; i += 4) {
    fn(v, s[i] / 255, s[i + 1] / 255, s[i + 2] / 255)
    for (let k = 0; k < 3; k++) d[i + k] = 255 * v[k]
    d[i + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return c
}
function describe(t, converted) {
  const size = t.shape ? t.shape.join(' × ') : t.shaper ? t.shaper + ' 点' : ''
  return [
    t.format?.toUpperCase(),
    kinds[t.kind],
    size,
    t.bits && t.bits + ' 位',
    t.mode,
    converted ? '转换成 CUBE 嵌入' : '原数据嵌入',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function lookupPanel({ doc, layer, above, paint, apply, download }) {
  const old = layer?.adjustment
  const body = `<div class="lutBody">
 <div class="lutBar">
 <select data-shelf aria-label="本机收藏"></select>
 <button data-keep title="将当前表加入本机收藏">收藏</button>
 <button data-remove title="从本机收藏移除所选表" disabled>移除</button>
 </div>
 <div class="lutBar"><label class="filePrompt">载入 3D LUT / ICC…<input data-load type="file" accept="${sources}"></label>
 <button data-original>提取原表</button>${old?.profile?.length && old.lut3DFileData?.length ? '<button data-profile>提取 ICC</button>' : ''}</div>
 <div data-details role="status"></div>
 <div class="lutGrid"></div>
 <div data-strip title="上方输入，下方输出"></div>
 <div data-read>
 ${choose('调色清单', 'index', {}, '')}
 ${toggle('将清单输出限制在 0–1', 'clamp', false)}
 ${choose('转换插值', 'interpolation', method, 'linear')}
 ${choose('3DL 位深', 'bits', { auto: '自动', 8: '8', 10: '10', 12: '12', 16: '16' }, 'auto')}
 ${field('转换网格', 'grid', 33, 'number', 'min="2" max="129"')}
 </div>
 <div class="lutOrder">${choose('数据顺序', 'dataOrder', order, 'rgb')}${choose('表格顺序', 'tableOrder', order, 'bgr')}</div>
 ${old?.lut3DFileData?.length && (!old.lookupType || old.lookupType === '3dlut') ? toggle('从嵌入原表重新生成 ' + escape(doc.mode) + ' 配置', 'rebuildProfile', false) : ''}
 ${slider('不透明度', 'strength', layer?.opacity ?? 1, 0, 100, '%', 1, 100)}
 <div class="lutBar">${toggle('仿色', 'dither', old?.dither ?? true)} <button data-reset>复位</button></div></div>`
  let source,
    preset,
    table,
    settings = {},
    strength = layer?.opacity ?? 1,
    modified = false,
    serial = 0,
    selection
  const kind = 'color lookup'
  const { box, q, preview } = propertyPanel({
    doc,
    paint,
    apply,
    title: old ? '编辑颜色查找' : '颜色查找',
    body,
    ops() {
      check(old || source, '请选择预设或导入查找表')
      const cmd = layer
        ? { op: 'editAdjustment', id: layer.id, kind, settings: { ...settings } }
        : { op: 'adjustment', above, kind, settings: { ...settings } }
      if (preset) cmd.settings.preset = preset
      else if (source) cmd.lookup = source
      const list = [cmd]
      if (modified) list.push({ op: 'set', id: layer?.id ?? doc.nextId, opacity: strength })
      return list
    },
  })
  box.classList.add('lookupPanel')
  const el = (k) => q('[name="' + k + '"]'),
    shelf = q('[data-shelf]'),
    choices = q('.lutGrid')
  const commit = q('[data-commit]'),
    error = q('.warn')
  const warn = (e) => {
    error.textContent = e.message
    error.hidden = false
  }
  const show = (k, v) => (el(k).closest('label').hidden = !v)
  function refresh() {
    const cube = table && ['cube', 'itx'].includes(table.format)
    const cdl = table?.kind === 'cdl'
    const native =
      table &&
      ['3dl', 'look', 'cube', 'itx'].includes(table.format) &&
      table.kind === '3d' &&
      (!cube || !table.shaper)
    const convert =
      !!source &&
      !['icc', 'icm'].includes(table.format) &&
      (!native || settings.interpolation || settings.bits)
    q('.lutOrder').hidden = !cube
    if (el('rebuildProfile')) show('rebuildProfile', !source)
    show('index', cdl)
    show('clamp', cdl)
    show('interpolation', source && table.shape)
    show('bits', source && table.format === '3dl')
    show('grid', convert)
    if (!convert) delete settings.grid
    if (table) {
      q('[data-details]').textContent = [
        source?.name || old?.name || table.title,
        describe(table, convert),
        table.ignored?.length ? '忽略非标准节点 ' + table.ignored.join('、') : '',
      ]
        .filter(Boolean)
        .join(' · ')
      q('[data-strip]').replaceChildren(lookupChart(table, 416, 76))
    } else {
      q('[data-details]').textContent = '选择下方风格，或拖放查找表到此面板'
      q('[data-strip]').replaceChildren()
    }
    const present = !!(source || old?.profile?.length || old?.lut3DFileData?.length)
    q('[data-original]').disabled = !present
    q('[data-keep]').disabled = !present
    q('[data-remove]').disabled = selection == null
    commit.disabled = !source && !old
    for (const b of choices.children) b.setAttribute('aria-pressed', String(b.dataset.preset === preset))
  }
  function activate(input, key, id) {
    const next = input ? readLookup(input.bytes, input.name, {}, doc) : old ? embeddedLookup(old, doc) : null
    source = input
    preset = key
    table = next
    selection = id
    settings = { dither: el('dither').checked }
    if (el('rebuildProfile')) el('rebuildProfile').checked = false
    shelf.value = id == null ? '' : String(id)
    el('tableOrder').value = (input ? null : old?.tableOrder) ?? 'bgr'
    el('dataOrder').value = (input ? null : old?.dataOrder) ?? 'rgb'
    el('bits').value = 'auto'
    el('interpolation').value = 'linear'
    el('grid').value = '33'
    el('clamp').checked = false
    el('index').innerHTML = options(table?.titles || {}, '0')
    error.hidden = true
    refresh()
    if (old || source) preview()
    else paint()
  }
  function select(id) {
    serial++
    try {
      activate(presetLookup(id), id)
    } catch (e) {
      warn(e)
    }
  }
  function change(e) {
    const f = e.target
    if ((!f.name && !f.dataset.for) || f.type === 'file') return
    const pair = readSetting(f)
    if (!pair) return
    const [key, value] = pair
    if (key === 'strength') {
      modified = true
      strength = value
    } else if (['grid', 'bits', 'index'].includes(key)) {
      if (value === 'auto') delete settings[key]
      else settings[key] = Number(value)
    } else if (key === 'interpolation' && value === 'linear') delete settings[key]
    else settings[key] = value
    try {
      if (source) table = readLookup(source.bytes, source.name, settings, doc)
      else if (old) table = embeddedLookup({ ...old, ...settings }, doc)
      refresh()
      if (source || old) preview()
    } catch (e) {
      warn(e)
      commit.disabled = true
    }
  }
  q('.lutBody').oninput = change
  async function load(next, id) {
    const n = ++serial
    try {
      const file = await next
      check(file, '找不到查找表')
      check((file.size ?? file.bytes?.length) <= lookupLimit, '查找表超过 96 MiB')
      const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(await file.arrayBuffer())
      if (n === serial && box.open) activate({ bytes, name: file.name }, undefined, id)
    } catch (e) {
      if (n === serial && box.open) {
        shelf.value = selection ?? ''
        warn(e)
      }
    }
  }
  q('[data-load]').onchange = (e) => {
    if (e.target.files?.length) load(e.target.files[0])
    e.target.value = ''
  }
  box.ondragover = (e) => {
    e.stopPropagation()
    e.preventDefault()
  }
  box.ondrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer.files.length) load(e.dataTransfer.files[0])
  }
  q('[data-reset]').onclick = () => {
    serial++
    el('dither').checked = old?.dither ?? true
    strength = layer?.opacity ?? 1
    modified = false
    el('strength').value = Math.round(strength * 100)
    readSetting(el('strength'))
    try {
      activate()
    } catch (e) {
      warn(e)
    }
  }
  function current(profile = false) {
    if (source && !profile) return source
    const { format, bytes } = originalLookup(old, profile)
    const base = lutText((old.name || 'Lookup').split(/[\\/]/).at(-1)).replace(/\.[^.]+$/, '') || 'Lookup'
    return { bytes, name: base + '.' + format }
  }
  for (const b of box.querySelectorAll('[data-original],[data-profile]'))
    b.onclick = async () => {
      try {
        const { name, bytes } = current(b.hasAttribute('data-profile'))
        if (await download(name, bytes, 'application/octet-stream')) toast('已提取查找表原始数据')
      } catch (e) {
        warn(e)
      }
    }
  async function saved() {
    const rows = await listLooks()
    shelf.innerHTML =
      '<option value="">本机收藏（' +
      rows.length +
      '）</option>' +
      rows.map((x) => `<option value="${x.id}">${escape(x.label)}</option>`).join('')
    shelf.value = selection ?? ''
  }
  shelf.onchange = () => {
    if (shelf.value) load(readLook(+shelf.value), +shelf.value)
    else {
      selection = undefined
      q('[data-remove]').disabled = true
    }
  }
  q('[data-keep]').onclick = async () => {
    try {
      const file = current()
      const id = await keepLook(file, table.title || file.name)
      selection = id
      await saved()
      q('[data-remove]').disabled = false
      toast('查找表已加入本机收藏')
    } catch (e) {
      warn(e)
    }
  }
  q('[data-remove]').onclick = async () => {
    try {
      await removeLook(selection)
      selection = undefined
      await saved()
      q('[data-remove]').disabled = true
    } catch (e) {
      warn(e)
    }
  }
  saved().catch(() => {
    shelf.innerHTML = '<option>收藏库不可用</option>'
  })
  try {
    activate()
  } catch (e) {
    refresh()
    warn(e)
  }
  const before = thumbSource(doc)
  for (const [key, label] of Object.entries(lookupPresets)) {
    const b = document.createElement('button')
    b.dataset.preset = key
    b.onclick = () => select(key)
    b.append(thumb(before, key), label)
    choices.append(b)
  }
}
