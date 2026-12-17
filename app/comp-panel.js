import { exportDialog } from './bulk-export.js'
import { btn, escape, field, showDialog, toast } from './ui.js'
import { icon } from './icons.js'
import { describeComps } from '../core/layer-comps.js'
import { compSheet, renderComp } from '../core/proof-sheet.js'
import { check } from '../core/surface.js'

const flags = {
  visibility: '可见性',
  position: '位置',
  appearance: '外观与图层样式',
  smart: '智能对象的图层复合',
}
let defaults = { visibility: true, position: true, appearance: true, smart: true }
export function compPanel({ tab, showUpper, apply, download }) {
  let run = 0
  const names = {
    apply: '应用图层复合',
    restore: '还原文档状态',
    add: '新建图层复合',
    update: '更新图层复合',
    duplicate: '复制图层复合',
    options: '图层复合选项',
    remove: '删除图层复合',
    reorder: '移动图层复合',
  }
  const edit = (o) => apply({ op: 'comp', ...o }, names[o.action], tab().selected)
  const focused = (t, info) =>
    info?.list.find((c) => c.id === t.compFocus) ||
    info?.list.find((c) => c.id === info.lastApplied) ||
    info?.list[0]
  function panel(el) {
    const t = tab(),
      d = t.doc,
      info = describeComps(d),
      focus = focused(t, info),
      list = info?.list || []
    const generation = ++run
    const button = (key, ico, title, disabled = false) =>
      btn('comp:' + key, ico, title, '', 15, disabled ? 'disabled' : '')
    const row = (c) => {
      const active = c.id === info.lastApplied
      const detail = Object.keys(flags)
        .filter((k) => c[k])
        .map((k) => flags[k])
        .join('、')
      const hint = [
        c.name,
        c.comment,
        detail,
        c.missing ? '有 ' + c.missing + ' 个原图层已删除或转换' : '',
        c.unrecorded ? '有 ' + c.unrecorded + ' 个图层未记录' : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return `<div class="compRow ${focus?.id === c.id ? 'focused' : ''}" data-variant="${c.id}" title="${escape(hint)}">
        <button data-action="comp:apply:${c.id}" aria-label="应用 ${escape(c.name)}" aria-pressed="${active}" class="applyComp">${icon(active ? 'Check' : 'SquareDashed', 15)}</button>
        <button data-action="comp:focus:${c.id}" class="compSelect" aria-pressed="${focus?.id === c.id}">
          <canvas width="84" height="56" aria-hidden="true"></canvas>
          <span>${escape(c.name)}<small>${escape(c.comment || detail || '未设置记录项目')}</small></span>
          ${c.unrecorded || c.missing ? icon('TriangleAlert', 13) : ''}
        </button>
       </div>`
    }
    const old = el.querySelector('.compList')?.scrollTop || 0
    el.innerHTML = `<div class="compPanel"><div class="row compHead">
     ${button('prev', 'ChevronLeft', '应用上一个图层复合', !list.length)}${button('next', 'ChevronRight', '应用下一个图层复合', !list.length)}
     <button class="restoreComp" data-action="comp:restore" ${info?.hasRestore ? '' : 'disabled'} title="还原上一个文档状态">${icon('History', 14)}上一个文档状态</button>
     <span class="grow"></span>${btn('menu:图层复合', 'Ellipsis', '图层复合菜单')}
     </div>
     <div class="compList">${list.length ? list.map(row).join('') : `<div class="compEmpty">保存不同的图层组合与布局<br>${btn('comp:add', 'Plus', '新建图层复合', '新建图层复合')}</div>`}</div>
     <div class="row compFoot">${button('up', 'ArrowUp', '上移', !focus?.index)}${button('down', 'ArrowDown', '下移', !focus || focus.index === list.length - 1)}${button('sheet', 'Grid2x2', '导出带名称和备注的联系表', !focus)}
     <span class="grow"></span>${button('options', 'Settings2', '编辑名称与记录项目', !focus)}${button('update', 'RotateCcw', '更新选中的图层复合', !focus)}${button('duplicate', 'Copy', '复制图层复合', !focus)}${button('add', 'SquarePlus', '新建图层复合')}${button('remove', 'Trash2', '删除图层复合', !focus)}
     </div></div>`
    const rows = el.querySelector('.compList')
    rows.scrollTop = old
    const selected = rows.querySelector('.focused')
    if (selected) {
      const rect = selected.getBoundingClientRect(),
        range = rows.getBoundingClientRect()
      if (rect.top < range.top) rows.scrollTop += rect.top - range.top
      else if (rect.bottom > range.bottom) rows.scrollTop += rect.bottom - range.bottom
    }
    for (const b of rows.querySelectorAll('.compSelect')) b.ondblclick = () => command('options')
    if (!list.length) return
    const previews = () => {
      if (generation !== run || tab().doc !== d || !rows.isConnected) return
      const bounds = rows.getBoundingClientRect()
      const node = Array.from(rows.querySelectorAll('canvas:not([data-ready])')).find((c) => {
        const rect = c.getBoundingClientRect()
        return rect.bottom >= bounds.top && rect.top <= bounds.bottom
      })
      if (!node) return
      const id = Number(node.closest('[data-variant]').dataset.variant)
      node.dataset.ready = '1'
      const ctx = node.getContext('2d')
      if (d.width * d.height > 6000000 && info.lastApplied !== id) {
        ctx.fillStyle = '#c5ccd5'
        ctx.font = '600 25px system-ui'
        ctx.textAlign = 'center'
        ctx.fillText(list.findIndex((c) => c.id === id) + 1, 42, 36)
      } else
        try {
          const image = renderComp(d, { compId: id })
          const scale = Math.min(84 / d.width, 56 / d.height)
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(
            image,
            (84 - d.width * scale) / 2,
            (56 - d.height * scale) / 2,
            d.width * scale,
            d.height * scale,
          )
        } catch (e) {
          node.title = e.message
          ctx.fillStyle = '#e9b865'
          ctx.font = 'bold 28px sans-serif'
          ctx.fillText('!', 36, 37)
        }
      requestAnimationFrame(previews)
    }
    rows.onscroll = () => requestAnimationFrame(previews)
    requestAnimationFrame(previews)
  }
  async function command(arg) {
    const [action, value] = arg.split(':')
    const t = tab(),
      d = t.doc,
      info = describeComps(d),
      list = info?.list || []
    const focus = focused(t, info),
      compId = focus?.id
    if (action !== 'add') check(list.length, '请先创建图层复合')
    if (action === 'focus') {
      t.compFocus = +value
      for (const row of document.querySelectorAll('.compRow')) {
        const active = +row.dataset.variant === t.compFocus
        row.classList.toggle('focused', active)
        row.querySelector('.compSelect').setAttribute('aria-pressed', String(active))
      }
      const index = list.findIndex((c) => c.id === t.compFocus)
      for (const [key, off] of [
        ['up', index === 0],
        ['down', index === list.length - 1],
      ])
        document.querySelector('[data-action="comp:' + key + '"]').disabled = off
      return
    }
    if (action === 'archive') return exportDialog(t, 'comps', '图层复合', download)
    if (action === 'sheet') {
      const image = compSheet(d)
      const blob = await new Promise((r) => image.toBlob(r, 'image/png'))
      check(blob, '无法编码联系表')
      if (await download(t.name.replace(/\.[^.]+$/, '') + '-复合联系表.png', blob, 'image/png'))
        toast('已导出 ' + list.length + ' 个方案的联系表')
      return
    }
    if (action === 'restore') return edit({ action })
    if (action === 'apply' || action === 'prev' || action === 'next') {
      const previous = list.findIndex((c) => c.id === info.lastApplied)
      const i =
        previous === -1
          ? action === 'prev'
            ? list.length - 1
            : 0
          : (previous + (action === 'prev' ? -1 : 1) + list.length) % list.length
      const id = action === 'apply' ? Number(value) : list[i].id
      t.compFocus = id
      edit({ action: 'apply', compId: id })
      return
    }
    if (action === 'up' || action === 'down')
      return edit({ action: 'reorder', compId, to: focus.index + (action === 'up' ? -1 : 1) })
    if (action === 'duplicate') {
      edit({ action, compId })
      t.compFocus = t.doc.layerComps.list[focus.index + 1].id
      return showUpper('comps')
    }
    if (action === 'update') return edit({ action, compId })
    if (action === 'remove')
      return showDialog(
        names.remove,
        '<div>删除「' + escape(focus.name) + '」及其记录的状态？图层会保留。</div>',
        '删除',
        () => edit({ action, compId }),
      )
    const add = action === 'add',
      partial = action === 'partial'
    const current = add ? defaults : focus
    const options = Object.entries(flags)
      .filter(([k]) => !partial || focus[k])
      .map(
        ([k, v]) => `<label><input type="checkbox" name="${k}" ${current[k] ? 'checked' : ''}> ${v}</label>`,
      )
      .join('')
    showDialog(
      partial ? '重新捕捉所选图层' : names[action],
      `${partial ? '将选中的 ' + t.selected.length + ' 个图层更新到「' + escape(focus.name) + '」' : field('名称', 'name', add ? '图层复合 ' + (list.length + 1) : focus.name, 'text', 'autofocus maxlength="255"')}
    <div class="compChecks">${options}</div>
    ${partial ? '' : `<label>备注<textarea name="comment" maxlength="8192" rows="3" placeholder="可选，导出联系表时一并显示">${escape(current.comment)}</textarea></label>`}`,
      partial ? '更新' : add ? '新建' : '确定',
      (form) => {
        check(tab() === t && t.doc === d, '请在原文档中重新操作')
        const bits = Object.fromEntries(Object.keys(flags).map((k) => [k, !!form[k]]))
        if (partial) check(Object.values(bits).some(Boolean), '请至少选择一项')
        edit(
          partial
            ? { action: 'update', compId, ids: t.selected, record: Object.keys(bits).filter((k) => bits[k]) }
            : { action, compId: add ? undefined : compId, name: form.name, comment: form.comment, ...bits },
        )
        if (add) {
          defaults = bits
          t.compFocus = t.doc.layerComps.lastApplied
        }
        showUpper('comps')
      },
    )
  }
  return { panel, command }
}
