import { tools, menus, submenus } from './ui.js'
import { presetNames } from './workspace-state.js'
import { shortcutKey } from '../core/shortcut-key.js'
import { kysBindings } from '../core/kys-map.js'

// Snapshot before the toolbar and workspace pickers add document-specific rows.
// The same fixed list is imported by the CLI and the menu preferences panel.
export const keyAlias = {
  'tool-select': 'selTool:rectangle',
  'tool-lasso': 'selTool:lasso',
  'tool-wand': 'selTool:wand',
  'smart-transform': 'resizeLayer',
}
export const commandId = (id) => (Object.hasOwn(keyAlias, id) ? keyAlias[id] : id)
function catalog() {
  const rows = new Map()
  function add(category, id, title, key, tool = false) {
    if (id.startsWith('menu:') || Object.hasOwn(keyAlias, id)) return
    if (rows.has(id)) {
      const row = rows.get(id)
      if (!row.categories.includes(category)) row.categories.push(category)
      return
    }
    const defaults = key ? [shortcutKey(key)] : []
    if (defaults.includes(null)) throw Error('Invalid shortcut for ' + id)
    rows.set(id, {
      id,
      title: title.replace(/…$/, ''),
      category,
      categories: [category],
      tool,
      defaults,
      kys: kysBindings.has(id),
    })
  }
  for (const [k, , name, key] of tools.filter(Boolean)) {
    const variants = submenus['tool:' + k]
    if (variants)
      for (const [id, label, code] of variants) add('工具', id, label + '工具', code?.replace('⇧', ''), true)
    else add('工具', 'tool-' + k, name + '工具', key.replace('⇧', ''), true)
  }
  for (const [c, items] of Object.entries({ ...menus, ...submenus })) {
    if (c.startsWith('tool:')) continue
    for (const [id, title, key] of items.filter(Boolean)) add(c, id, title, key)
  }
  for (const [id, title] of Object.entries(presetNames)) add('工作区', 'workspace:use:' + id, title)
  for (const [id, title, key] of [
    ['defaultColors', '恢复默认前景色和背景色', 'D'],
    ['swap', '交换前景色和背景色', 'X'],
    ['foreColor', '选择前景色'],
    ['backColor', '选择背景色'],
    ['brush:smaller', '减小画笔直径', '['],
    ['brush:larger', '增大画笔直径', ']'],
    ['brush:softer', '降低画笔硬度', '{'],
    ['brush:harder', '提高画笔硬度', '}'],
    ['brush:pressure', '压感控制大小'],
    ['brush:pressureOpacity', '压感控制不透明度'],
    ['brush:airbrush', '喷枪模式'],
  ])
    add('工具选项', id, title, key)
  rows.get('action:togglePanel').defaults.push('Alt+F9')
  rows.get('arrange:next').defaults.push('Mod+`')
  rows.get('arrange:previous').defaults.push('Mod+Shift+`')
  return [...rows.values()]
}
export const shortcutRows = catalog()
