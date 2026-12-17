import { locate } from '../core/document.js'
import { styleInfo } from '../core/style-edit.js'
import { effectNames } from '../core/styles.js'
import { check } from '../core/surface.js'
import { btn, toast } from './ui.js'
import { libraryPanel } from './style-presets.js'
import { copyStyle, pasteStyle } from './style-shelf.js'
import { stylesPanel, scalePanel, lightPanel } from './style-editor.js'

const open = (tab, id) => tab.openEffects?.get(id) ?? true
export function styleBadge(l, tab) {
  if (!l.effects) return ''
  const visible = open(tab, l.id)
  return `<em title="双击编辑图层样式">fx</em>${btn('style:fold:' + l.id, visible ? 'ChevronUp' : 'ChevronDown', visible ? '折叠效果' : '展开效果', '', 14, 'class="fxFold"')}`
}
export function styleRows(l, tab, level) {
  if (!l.effects || !open(tab, l.id)) return ''
  const items = styleInfo(l)
  if (!items.length) return ''
  const group = 'style:toggle:' + l.id
  const eye = (action, on) =>
    btn(action, on ? 'Eye' : 'EyeOff', on ? '隐藏效果' : '显示效果', '', 14, on ? '' : 'class="off"')
  return `<section class="fxChildren" style="--offset:${level * 14}px">
   <div>${eye(group, !l.effects.disabled)}${btn('style:edit:' + l.id, null, '编辑图层样式', '效果')}</div>
   ${items
     .slice()
     .reverse()
     .map(({ kind, index, enabled }) => {
       const tail = l.id + ':' + kind + ':' + index
       const name = effectNames[kind] + (l.effects[kind]?.length > 1 ? ' ' + (index + 1) : '')
       return `<div class="fxChild ${l.effects.disabled || !enabled ? 'off' : ''}">${eye('style:toggle:' + tail, enabled)}${btn('style:edit:' + tail, null, '编辑' + name, name)}</div>`
     })
     .join('')}
 </section>`
}
export function styleCommand(key, { tab, paint, apply, select, download, layers }) {
  const doc = tab.doc
  const [, action, which, kind, index] = key.split(':')
  const id = which ? +which : tab.id
  const l = locate(doc, id).l
  if (action === 'fold') {
    const shown = open(tab, id)
    tab.openEffects ??= new Map()
    tab.openEffects.set(id, !shown)
    return layers()
  }
  const ids = tab.selected
  const host = { doc, layer: l, ids, paint, download, apply: (steps, label) => apply(steps, label, ids) }
  if (action === 'edit') {
    if (tab.id !== id) select(id)
    return stylesPanel({ ...host, apply, initial: kind ? { kind, index: +index } : undefined })
  }
  if (action === 'toggle') {
    const item = kind && styleInfo(l).find((e) => e.kind === kind && e.index === +index)
    return apply(
      item
        ? { op: 'effect', id, kind, index: +index, enabled: !item.enabled }
        : { op: 'layerStyle', action: 'visibility', id, visible: !!l.effects.disabled },
      '效果可见性',
      ids,
    )
  }
  if (action === 'library') return libraryPanel(host)
  if (action === 'copy') {
    copyStyle(doc, l)
    return toast('已拷贝图层样式，可在其他文档中粘贴')
  }
  if (action === 'paste') return apply(pasteStyle(ids), '粘贴图层样式', ids)
  if (action === 'light') return lightPanel(host)
  check(
    ids.some((id) => locate(doc, id).l.effects),
    '当前选择没有样式',
  )
  if (action === 'scale') return scalePanel(host)
  if (action === 'clear') return apply({ op: 'layerStyle', action: 'clear', ids }, '清除图层样式', ids)
  if (action === 'visible') {
    const visible = ids.some((id) => locate(doc, id).l.effects?.disabled)
    return apply({ op: 'layerStyle', action: 'visibility', ids, visible }, '切换效果可见性', ids)
  }
}
