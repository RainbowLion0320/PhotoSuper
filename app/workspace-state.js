// A portable, data-only subset. Do not serialize a DOM tree, document,
// user-supplied scripts, filesystem paths or arbitrary styles.
const kind = 'PhotoSuper.Workspace'
export const workspaceKey = kind + '.1'
export const upperNames = { color: '颜色', swatches: '色板', properties: '属性', comps: '图层复合' }
export const pageNames = { layers: '图层', channels: '通道', paths: '路径', history: '历史记录' }
export const presetNames = {
  basic: '基本功能',
  photo: '摄影',
  paint: '绘画',
  graphic: '图形与 Web',
  motion: '动感',
  review: '校对',
}
export const dockModes = { dock: '停靠', float: '浮动', hide: '隐藏' }
export const densityNames = { normal: '标准', tight: '紧凑', large: '宽松' }
export const panelNames = { histogram: '直方图', actions: '动作', analysis: '分析' }
export const paperColors = { charcoal: '深灰', gray: '中灰', black: '黑色', white: '白色' }
const object = (x) => x && typeof x === 'object' && !Array.isArray(x)
function requireValue(ok, label) {
  if (!ok) throw Error('工作区设置无效 · ' + label)
}
function keys(o, template, label) {
  requireValue(object(o) && Object.keys(o).every((k) => Object.hasOwn(template, k)), label)
}
function one(value, choices) {
  requireValue(choices.includes(value), '未知选项')
  return value
}
function limit(n, min, max) {
  requireValue(Number.isFinite(n) && n >= min && n <= max, '尺寸或位置超出范围')
  return n
}
function list(source, allowed, complete = false) {
  requireValue(
    Array.isArray(source) &&
      source.length <= allowed.length &&
      new Set(source).size === source.length &&
      source.every((k) => allowed.includes(k)),
    '面板或工具顺序',
  )
  return complete ? [...source, ...allowed.filter((k) => !source.includes(k))] : source.slice()
}
export function layoutName(value) {
  requireValue(
    typeof value === 'string' &&
      value.trim() &&
      value.length <= 48 &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value),
    '名称应为 1 到 48 个可见字符',
  )
  return value.trim().normalize('NFC')
}
export function workspaceLibrary(tools) {
  const slots = tools.filter((t) => t && !t[4]).map((t) => t[0])
  const standardBreaks = tools.filter((t, i) => t && i > 0 && !tools[i - 1]).map((t) => t[0])
  const group = (x, y, w, h) => ({ mode: 'dock', x, y, w, h })
  const auxiliary = (x, y) => ({ open: false, x, y })
  const base = {
    width: 0,
    upperHeight: 0,
    side: 'right',
    toolSide: 'left',
    columns: 1,
    density: 'normal',
    backdrop: 'charcoal',
    reverse: false,
    folded: false,
    collapsed: false,
    upper: 'color',
    page: 'layers',
    timeline: 'auto',
    rulers: true,
    order: slots,
    hidden: [],
    separators: standardBreaks,
    topTabs: Object.keys(upperNames),
    bottomTabs: Object.keys(pageNames),
    top: group(0.94, 0.14, 342, 284),
    bottom: group(0.94, 0.96, 342, 495),
    histogram: auxiliary(0.04, 0.31),
    actions: auxiliary(0.16, 0.25),
    analysis: auxiliary(0.07, 0.59),
    analysisTab: 'info',
  }
  const first = (...values) => list(values, slots, true)
  const preset = {
    basic: {},
    photo: {
      width: 318,
      upper: 'properties',
      upperHeight: 236,
      histogram: auxiliary(0.02, 0.21),
      order: first('move', 'crop', 'pipette', 'spotHeal', 'clone', 'brush', 'select', 'lasso', 'wand'),
      separators: ['select', 'pen', 'hand'],
    },
    paint: {
      columns: 2,
      width: 313,
      upperHeight: 314,
      order: first('brush', 'erase', 'gradient', 'pipette', 'blur', 'dodge', 'history', 'clone'),
      separators: ['move', 'pen', 'hand'],
    },
    graphic: {
      upper: 'properties',
      width: 334,
      density: 'tight',
      order: first('move', 'text', 'rect', 'pen', 'direct', 'select', 'pipette'),
      separators: ['select', 'spotHeal', 'hand'],
    },
    motion: { timeline: 'on', upper: 'comps', upperHeight: 190, density: 'tight', width: 333 },
    review: {
      width: 305,
      upper: 'comps',
      page: 'history',
      rulers: false,
      hidden: slots.filter((k) => !['move', 'zoom', 'hand', 'pipette', 'select'].includes(k)),
      separators: ['hand'],
      backdrop: 'gray',
    },
  }
  preset.photo.histogram.open = true
  function layout(value) {
    keys(value, base, '未知面板字段')
    const s = { ...base, ...value }
    for (const key of ['folded', 'collapsed', 'reverse', 'rulers'])
      requireValue(typeof s[key] === 'boolean', key)
    for (const key of ['side', 'toolSide']) one(s[key], ['left', 'right'])
    one(s.columns, [1, 2])
    one(s.timeline, ['auto', 'on', 'off'])
    one(s.density, Object.keys(densityNames))
    one(s.backdrop, Object.keys(paperColors))
    one(s.upper, Object.keys(upperNames))
    one(s.page, Object.keys(pageNames))
    one(s.analysisTab, ['info', 'notes', 'log', 'groups'])
    if (s.width !== 0) limit(s.width, 252, 640)
    if (s.upperHeight !== 0) limit(s.upperHeight, 100, 1280)
    s.order = list(s.order, slots, true)
    s.hidden = list(s.hidden, slots)
    s.separators = list(s.separators, slots)
    s.topTabs = list(s.topTabs, base.topTabs, true)
    s.bottomTabs = list(s.bottomTabs, base.bottomTabs, true)
    for (const key of ['top', 'bottom', ...Object.keys(panelNames)]) {
      const p = s[key]
      keys(p, base[key], key)
      limit(p.x, 0, 1)
      limit(p.y, 0, 1)
      if (key === 'top' || key === 'bottom') {
        one(p.mode, Object.keys(dockModes))
        limit(p.w, 252, 900)
        limit(p.h, 142, 1800)
      } else requireValue(typeof p.open === 'boolean', key)
      s[key] = { ...p }
    }
    return s
  }
  function builtIn(key) {
    requireValue(Object.hasOwn(preset, key), '预设')
    return layout(preset[key])
  }
  function entry(value) {
    keys(value, { name: 1, layout: 1 }, '自定工作区')
    return { name: layoutName(value.name), layout: layout(value.layout) }
  }
  function read(text) {
    requireValue(typeof text === 'string' && text.length <= 200000, '文件过大')
    const source = JSON.parse(text)
    keys(source, { kind, version: 1, workspace: 1 }, '工作区文件')
    requireValue(source.kind === kind && source.version === 1, '文件版本')
    return entry(source.workspace)
  }
  function write(name, data) {
    return JSON.stringify({ kind, version: 1, workspace: entry({ name, layout: data }) }, null, 2)
  }
  function shelf(value) {
    keys(value, { custom: 1, active: 1, draft: 1 }, '本机工作区')
    requireValue(Array.isArray(value.custom) && value.custom.length <= 30, '最多保存 30 个工作区')
    const custom = value.custom.map(entry)
    const reserved = [...Object.values(presetNames), ...custom.map((c) => c.name)]
    requireValue(new Set(reserved).size === reserved.length, '名称重复')
    const active = one(value.active, [...Object.keys(presetNames), ...custom.map((c, i) => 'my' + i)])
    return { active, custom, draft: layout(value.draft) }
  }
  return { layout, read, write, builtIn, shelf, slots }
}
export function newLayoutName(initial, custom) {
  const used = new Set([...Object.values(presetNames), ...custom.map((c) => c.name)])
  if (!used.has(initial)) return initial
  for (let i = 2; i <= 100; i++) {
    const name = Array.from(initial).slice(0, 22).join('') + ' ' + i
    if (!used.has(name)) return name
  }
  throw Error('请使用其他名称')
}
