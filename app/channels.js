import { $, escape, btn, showDialog, choose, field } from './ui.js'
import {
  componentNames,
  componentCanvas,
  plateCanvas,
  plateSamples,
  processPreviews,
} from '../core/channels.js'
import { renderDocument, surface } from '../core/document.js'
import { maxSample } from '../core/channel-bytes.js'
import { parseHex } from '../core/colors.js'
import { check } from '../core/surface.js'

const kinds = { protected: '被蒙版区域', selected: '所选区域', spot: '专色' }
export const plateIndex = (tab) =>
  tab.channel?.startsWith('a') && tab.doc.plates?.[+tab.channel.slice(1)] ? +tab.channel.slice(1) : -1
export const componentIndex = (tab) => {
  if (!tab.channel?.startsWith('c') || tab.doc.fixedChannels) return -1
  const id = Number(tab.channel.slice(1))
  return componentNames[tab.doc.mode]?.[id] ? id : -1
}
export function inkValue(hex) {
  const c = parseHex(hex)
  return Math.round(c.r * 0.299 + c.g * 0.587 + c.b * 0.114)
}
export function channelPreview(tab, d) {
  if (tab.channel?.startsWith('c')) return componentCanvas(d, +tab.channel.slice(1))
  const i = plateIndex(tab)
  if (i < 0 || !d.plates?.[i]) return renderDocument(d)
  if (!tab.rubylith) return plateCanvas(d, i)
  const c = renderDocument(d),
    ctx = c.getContext('2d'),
    im = ctx.getImageData(0, 0, d.width, d.height)
  const p = d.plates[i],
    color = parseHex(p.color),
    a = plateSamples(d, i),
    max = maxSample(d.depth)
  for (let k = 0, j = 0; k < a.length; k++, j += 4) {
    const value = a[k] / max,
      weight = p.opacity * (p.kind === 'selected' ? value : 1 - value)
    const opacity = (im.data[j + 3] / 255) * (1 - weight) + weight
    if (opacity <= 0) continue
    const w = weight / opacity
    im.data[j] = im.data[j] * (1 - w) + color.r * w
    im.data[j + 1] = im.data[j + 1] * (1 - w) + color.g * w
    im.data[j + 2] = im.data[j + 2] * (1 - w) + color.b * w
    im.data[j + 3] = opacity * 255
  }
  ctx.putImageData(im, 0, 0)
  return c
}
function ask(tab, edit, save) {
  const index = plateIndex(tab),
    plate = edit ? tab.doc.plates?.[index] : null
  const source = {
    ...(tab.selection ? { selection: '当前选区' } : {}),
    solid: '黑色',
    white: '白色',
    luminance: '合成亮度',
    transparency: '合成透明度',
    red: '红色分量',
    green: '绿色分量',
    blue: '蓝色分量',
  }
  showDialog(
    edit ? '通道选项' : '新建通道',
    field(
      '名称',
      'name',
      plate?.name || 'Alpha ' + ((tab.doc.plates?.length || 0) + 1),
      'text',
      'autofocus maxlength="255"',
    ) +
      choose('颜色指示', 'kind', kinds, plate?.kind || 'protected') +
      field('颜色', 'color', plate?.color || '#ff0000', 'color') +
      field(
        '不透明度 %',
        'opacity',
        Math.round((plate?.opacity ?? 0.5) * 100),
        'number',
        'min="0" max="100"',
      ) +
      (edit ? '' : choose('填充内容', 'origin', source, tab.selection ? 'selection' : 'solid')),
    edit ? '确定' : '创建',
    (v) => {
      const op = { name: v.name, kind: v.kind, opacity: +v.opacity / 100 }
      if (!plate || v.color.toLowerCase() !== plate.color.toLowerCase()) op.color = v.color
      if (v.origin === 'selection') Object.assign(op, { selection: tab.selection, value: 255 })
      else if (v.origin === 'white') op.value = 255
      else if (v.origin) op.origin = v.origin
      save(
        { op: 'channel', action: edit ? 'update' : 'add', ...op, ...(edit ? { index } : {}) },
        edit ? '通道选项' : '新建通道',
        edit ? index : tab.doc.plates?.length || 0,
      )
    },
  )
}
export function runChannelAction(name, { tab, apply, refresh, showLayers }) {
  const i = plateIndex(tab),
    d = tab.doc
  const save = (op, step, index) => {
    const before = tab.channel
    tab.channel = index >= 0 ? 'a' + index : ''
    try {
      apply(op, step)
    } catch (e) {
      tab.channel = before
      throw e
    }
  }
  if (name.startsWith('view-')) {
    tab.channel = name.slice(5)
    tab.rubylith = false
    tab.maskId = null
    return refresh()
  }
  if (name === 'add') return ask(tab, false, save)
  const component = componentIndex(tab)
  if (component >= 0) {
    if (name === 'invert')
      return apply(
        { op: 'component', id: tab.id, index: component, action: 'invert', selection: tab.selection },
        '分量反相',
      )
    if (name === 'duplicate')
      return save(
        {
          op: 'channel',
          action: 'add',
          origin: 'component',
          index: component,
          name: componentNames[d.mode][component] + ' 副本',
        },
        '复制颜色分量',
        d.plates?.length || 0,
      )
    if (name === 'mask') {
      save({ op: 'channelToMask', id: tab.id, index: component, component: true }, '从颜色分量创建蒙版', -1)
      return showLayers()
    }
  }
  check(i >= 0, '请选择一个 Alpha 或专色通道')
  if (name === 'update') return ask(tab, true, save)
  if (name === 'overlay') {
    tab.rubylith = !tab.rubylith
    return refresh()
  }
  if (name === 'mask') {
    save({ op: 'channelToMask', id: tab.id, index: i }, '载入通道为图层蒙版', -1)
    return showLayers()
  }
  if (name === 'duplicate')
    return save({ op: 'channel', action: name, index: i }, '复制通道', d.plates.length)
  if (name === 'remove') return save({ op: 'channel', action: name, index: i }, '删除通道', -1)
  if (name === 'invert')
    return save({ op: 'channel', action: name, index: i, selection: tab.selection }, '通道反相', i)
}
export function channelsPanel(tab, stack, previousScroll) {
  const d = tab.doc,
    rows = []
  const channels = componentNames[d.mode] || []
  const plates = d.plates || []
  if (tab.channel?.startsWith('a') && plateIndex(tab) < 0) tab.channel = ''
  rows.push({ label: d.mode, id: '', info: d.depth + ' 位' })
  if (channels.length && !d.fixedChannels)
    for (const [j, label] of channels.entries()) rows.push({ label, id: 'c' + j, info: '⌘' + (j + 3) })
  for (const [j, p] of plates.entries())
    rows.push({ label: p.name, id: 'a' + j, info: kinds[p.kind], color: p.color })
  const i = plateIndex(tab)
  const colorComponent = componentIndex(tab) >= 0
  const button = (key, icon, name, enabled = true, on) =>
    btn(
      'channel-' + key,
      icon,
      name,
      '',
      16,
      (enabled ? '' : 'disabled') + (on ? ' aria-pressed="true"' : ''),
    )
  stack.innerHTML =
    '<div id="rows" class="channels">' +
    rows
      .map(
        ({ label, id, info, color }, j) =>
          `<button data-action="channel-view-${id}" class="hrow ${(tab.channel || '') === id ? 'active' : ''}" title="${escape(label)}">
    <span class="thumb checked"><canvas width="84" height="60" data-channel-preview="${j}"></canvas></span>
    ${color ? '<i style="background:' + color + '"></i>' : ''}<span class="channelName">${escape(label)}</span><small>${info}</small></button>`,
      )
      .join('') +
    '</div>' +
    '<div class="channelHint">' +
    (i >= 0
      ? '可用画笔、橡皮擦和填充工具编辑通道'
      : tab.channel
        ? '编辑当前图层的颜色分量 · 透明度不变'
        : '可将选区保存为通道，再转为图层蒙版') +
    '</div>' +
    '<div id="layerActions">' +
    button('overlay', 'Eye', '叠加显示', i >= 0, tab.rubylith) +
    button('update', 'Settings2', '通道选项', i >= 0) +
    button('invert', 'Contrast', '通道反相', i >= 0 || colorComponent) +
    button(
      'mask',
      'SquareSplitVertical',
      '从通道创建图层蒙版',
      (i >= 0 || colorComponent) && !d.fixedChannels,
    ) +
    button('duplicate', 'Copy', '复制通道', i >= 0 || colorComponent) +
    button('add', 'SquarePlus', '新建通道', !['Bitmap', 'Indexed'].includes(d.mode)) +
    button('remove', 'Trash2', '删除通道', i >= 0) +
    '</div>'
  $('#rows').scrollTop = previousScroll
  const scale = Math.min(84 / d.width, 60 / d.height),
    w = Math.max(1, Math.round(d.width * scale)),
    h = Math.max(1, Math.round(d.height * scale))
  const small = surface(w, h)
  small.getContext('2d').drawImage(renderDocument(d), 0, 0, w, h)
  const view = { mode: d.mode, width: w, height: h, dirty: true }
  const inks =
    d.mode === 'CMYK' || d.mode === 'Lab'
      ? processPreviews(
          d,
          w,
          h,
          channels.map((_, i) => i),
        )
      : null
  for (const [j, item] of rows.entries()) {
    const canvas = stack.querySelector('[data-channel-preview="' + j + '"]')
    const ctx = canvas.getContext('2d')
    if (item.id.startsWith('a')) {
      const values = plateSamples(d, +item.id.slice(1)),
        max = maxSample(d.depth)
      const image = ctx.createImageData(w, h)
      for (let y = 0, k = 0; y < h; y++)
        for (let x = 0; x < w; x++, k += 4) {
          const v =
            (values[Math.floor((y * d.height) / h) * d.width + Math.floor((x * d.width) / w)] * 255) / max
          image.data[k] = image.data[k + 1] = image.data[k + 2] = v
          image.data[k + 3] = 255
        }
      ctx.putImageData(image, Math.floor((84 - w) / 2), Math.floor((60 - h) / 2))
    } else
      ctx.drawImage(
        item.id ? (inks?.[+item.id.slice(1)] ?? componentCanvas(view, +item.id.slice(1), small)) : small,
        Math.floor((84 - w) / 2),
        Math.floor((60 - h) / 2),
      )
  }
}
