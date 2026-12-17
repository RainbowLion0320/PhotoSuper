import { locate, flatten } from '../core/document.js'
import { check } from '../core/surface.js'
import { lockNames, layerLocks, labelNames, enabledLink } from '../core/layer-options.js'
import { topRows } from '../core/layer-stack.js'
import { showDialog, choose, btn, escape, $ } from './ui.js'
import { blendingPanel } from './blending.js'
import { labelColors } from './layer-menu.js'
import { icon } from './icons.js'

const lockIcons = {
  transparency: 'Grid2x2',
  composite: 'Brush',
  position: 'Move',
  artboards: 'Frame',
  all: 'LockKeyhole',
}
const alignIcons = {
  left: 'AlignStartVertical',
  centerX: 'AlignCenterVertical',
  right: 'AlignEndVertical',
  top: 'AlignStartHorizontal',
  centerY: 'AlignCenterHorizontal',
  bottom: 'AlignEndHorizontal',
}
const alignDesc = {
  left: '左对齐',
  centerX: '水平居中',
  right: '右对齐',
  top: '顶对齐',
  centerY: '垂直居中',
  bottom: '底对齐',
}
export function alignBar() {
  return `<div id="alignActions">${Object.entries(alignIcons)
    .map(([key, glyph]) => btn('layers:align:' + key, glyph, alignDesc[key], '', 15))
    .join('')}${btn('menu:对齐与分布', 'Ellipsis', '对齐与分布')}</div>`
}
export function layerBadges(l) {
  const locks = layerLocks(l)
  const link = l.linkGroup
    ? btn(
        'layers:linkBadge:' + l.id,
        enabledLink(l) ? 'Link2' : 'Link2Off',
        '选中链接图层，按住 Shift 点击以暂停或恢复',
        '',
        '14',
        'class="layerBadge linked ' + (enabledLink(l) ? '' : 'off') + '"',
      )
    : ''
  const lock = l.background || Object.values(locks).some(Boolean) || l.locked
  const title = l.background
    ? '将背景转为普通图层'
    : l.locked && !locks.all
      ? '父组已锁定'
      : Object.keys(lockNames)
          .filter((key) => locks[key])
          .map((key) => lockNames[key])
          .join('、') + '已锁定 · 点击解锁'
  return (
    link +
    (lock ? btn('layers:openLock:' + l.id, 'LockKeyhole', title, '', 13, 'class="layerBadge lock"') : '')
  )
}
export function labelStripe(l) {
  return l.layerColor && labelColors[l.layerColor] && l.layerColor !== 'none'
    ? ` data-label="${l.layerColor}" style="--label:${labelColors[l.layerColor]}"`
    : ''
}
export function lockBar() {
  return `<div id="layerLocks" class="row"><span>锁定</span>${Object.entries(lockIcons)
    .map(([key, ico]) => btn('layers:lock:' + key, ico, '锁定' + lockNames[key], '', 14))
    .join(
      '',
    )}<span class="grow"></span>${btn('menu:图层标记', 'Tag', '图层颜色标记', '', 14)}${btn('layers:toggle', 'Link2', '链接或取消链接', '', 15)}${btn('layers:blend', 'SlidersHorizontal', '混合选项', '', 15)}</div>`
}
export function showLocks(tab) {
  const ls = tab.selected.map((id) => locate(tab.doc, id).l)
  const locks = ls.map(layerLocks)
  const editable = tab.doc.compatibility.editable && !tab.doc.fixedChannels
  const set = (key, values, disabled = false) => {
    const control = $('#layerLocks [data-action="' + key + '"]')
    if (!control) return
    control.disabled = !editable || disabled
    control.setAttribute(
      'aria-pressed',
      values.every(Boolean) ? 'true' : values.some(Boolean) ? 'mixed' : 'false',
    )
  }
  for (const key of Object.keys(lockNames))
    set(
      'layers:lock:' + key,
      locks.map((p) => p[key]),
    )
  set(
    'layers:toggle',
    ls.map((l) => l.linkGroup),
    ls.length === 1 && !ls[0].linkGroup,
  )
  set('layers:blend', [false], ls.length !== 1 || ls[0].locked)
  const chip = $('#layerLocks [data-action="menu:图层标记"]')
  if (chip)
    chip.style.color =
      labelColors[ls[0]?.layerColor] === 'transparent' ? '' : labelColors[ls[0]?.layerColor] || ''
}
export function decorateLabels(tab, pane) {
  const current = locate(tab.doc, tab.id).l.layerColor || 'none'
  for (const b of pane.querySelectorAll('[data-action^="layers:label:"]')) {
    const key = b.dataset.action.split(':')[2]
    b.setAttribute('role', 'menuitemradio')
    b.setAttribute('aria-checked', String(current === key))
    b.innerHTML = `<span class="labelDot" style="background-color:${labelColors[key]}"></span>${labelNames[key]}<span class="grow"></span>${key === current ? icon('Check', 14) : ''}`
  }
}
export function dropTarget(row, e) {
  const r = row.getBoundingClientRect(),
    p = (e.clientY - r.top) / r.height
  return row.dataset.folder === 'true' && p >= 0.23 && p <= 0.77 ? 'insideTop' : p < 0.5 ? 'above' : 'below'
}
export function layerCommand(key, { tab, apply, select, paint, refresh }) {
  const d = tab.doc,
    id = tab.id,
    l = locate(d, id).l
  const ids = tab.selected,
    ls = ids.map((i) => locate(d, i).l)
  const [, action, arg] = key.split(':')
  const options = (params, label = '图层属性', which = ids) =>
    apply({ op: 'layerOptions', ids: which, ...params }, label)
  const many = (targets) => {
    check(targets?.length, '没有匹配的图层')
    select(
      targets.at(-1).id,
      targets.map((v) => v.id),
    )
  }
  const groupOf = (layer) => flatten(d.layers).filter((a) => a.linkGroup && a.linkGroup === layer.linkGroup)
  switch (action) {
    case 'all':
      return many(flatten(d.layers).filter((a) => !a.background))
    case 'similar':
      return many(flatten(d.layers).filter((a) => a.type === l.type))
    case 'label':
      return options({ label: arg }, '图层标记 · ' + labelNames[arg])
    case 'blend':
      return blendingPanel({ doc: d, layer: l, apply, paint })
    case 'lock': {
      const val = !ls.every((a) => layerLocks(a)[arg])
      return options({ protect: { [arg]: val } }, (val ? '锁定' : '解锁') + lockNames[arg])
    }
    case 'protect': {
      const output = {}
      return showDialog(
        '锁定所选图层',
        Object.entries(lockNames)
          .map(
            ([key, label]) => `<label class="pageFlag"><input type="checkbox" name="${key}">${label}</label>`,
          )
          .join(''),
        '确定',
        () => {
          if (Object.keys(output).length) options({ protect: output }, '图层锁定选项')
        },
        (form) => {
          for (const field of form.querySelectorAll('input')) {
            field.checked = ls.every((a) => layerLocks(a)[field.name])
            field.indeterminate = !field.checked && ls.some((a) => layerLocks(a)[field.name])
            field.onchange = () => (output[field.name] = field.checked)
          }
        },
      )
    }
    case 'openLock': {
      const a = locate(d, +arg).l
      if (a.background) return options({ unlockBackground: true }, '背景转换为图层', [a.id])
      check(!a.locked || a.protected?.all, '请先解锁上级图层组')
      return options(
        {
          protect: a.protected?.all
            ? { all: false }
            : Object.fromEntries(Object.keys(lockNames).map((k) => [k, false])),
        },
        '解除锁定',
        [a.id],
      )
    }
    case 'unlockBackground':
      return options({ unlockBackground: true }, '背景转换为图层', [id])
    case 'toggle': {
      const existing = l.linkGroup && ls.every((a) => a.linkGroup === l.linkGroup)
      return options({ link: existing ? 'unlink' : 'link' }, existing ? '解除链接' : '链接图层')
    }
    case 'link':
    case 'unlink':
      return options({ link: action }, action === 'link' ? '链接图层' : '解除链接')
    case 'toggleLink':
      return options({ link: l.linkGroupEnabled === false ? 'enable' : 'disable' }, '开关图层链接')
    case 'linkBadge':
    case 'selectLinks':
      return many(groupOf(action === 'linkBadge' ? locate(d, +arg).l : l))
    case 'up':
    case 'down':
    case 'front':
    case 'back':
      return apply({ op: 'reorder', ids, where: action }, '调整图层顺序')
    case 'empty':
      return apply({ op: 'emptyGroup', above: id }, '新建空白组')
    case 'ungroup': {
      const op = { op: 'ungroup', ids },
        label = '取消编组'
      const affected = ls.some(
        (a) =>
          a.mask ||
          a.vectorMask ||
          a.effects ||
          a.clipping ||
          a.opacity < 1 ||
          a.fillOpacity < 1 ||
          a.knockout ||
          a.channelBlendingRestrictions?.length ||
          a.blendMode !== 'pass through',
      )
      if (affected && ls.every((a) => a.children))
        return showDialog(label, '图层组的蒙版、样式与混合设置将被移除，组内的图层会保留。', '取消编组', () =>
          apply({ ...op, discardGroupEffects: true }, label),
        )
      return apply(op, label)
    }
    case 'solo': {
      const old = tab.solo
      if (old?.solo === id && old.doc === d) {
        tab.solo = null
        return apply(old.ops, '还原图层可见性')
      }
      const ops = [],
        restore = []
      function visible(list) {
        for (const a of list) {
          const on = a.id === id || (a.children && flatten(a.children).some((c) => c.id === id))
          if (!!on === !!a.hidden) {
            ops.push({ op: 'set', id: a.id, visible: !!on })
            restore.push({ op: 'set', id: a.id, visible: !a.hidden })
          }
          if (on && a.id !== id) visible(a.children)
        }
      }
      visible(d.layers)
      if (ops.length) {
        apply(ops, '单独显示图层', [id])
        tab.solo = { doc: tab.doc, solo: id, ops: restore }
      }
      return
    }
    case 'alignTo':
      return showDialog(
        '对齐参考',
        choose(
          '依据',
          'ref',
          { auto: '自动', layers: '所选图层', selection: '活动选区', canvas: '画布' },
          tab.alignTo || 'auto',
        ),
        '确定',
        (v) => {
          tab.alignTo = v.ref === 'auto' ? null : v.ref
          refresh()
        },
      )
    case 'align':
    case 'distribute':
      return apply(
        { op: action, ids, edge: arg, relative: tab.alignTo || undefined },
        action === 'align' ? '对齐图层' : '分布图层',
      )
    case 'flatten':
      return showDialog(
        '拼合图像',
        '隐藏图层将被丢弃，其余图层合并到白色底图。请保留分层原稿。',
        '拼合图像',
        () => apply({ op: 'mergeLayers', mode: 'flatten' }, '拼合图像'),
      )
    case 'stamp':
    case 'visible':
      return apply({ op: 'mergeLayers', mode: action }, action === 'stamp' ? '盖印可见图层' : '合并可见图层')
    case 'raster':
      return apply(
        topRows(d, ids).map((r) => ({ op: 'mergeLayers', ids: [r.l.id] })),
        '栅格化图层',
      )
    case 'merge': {
      const down = ids.length === 1 && !l.children
      return apply(
        { op: 'mergeLayers', ids, mode: down ? 'down' : 'selected' },
        down ? '向下合并' : '合并图层',
      )
    }
    default:
      throw Error('未知图层命令 ' + escape(key))
  }
}
