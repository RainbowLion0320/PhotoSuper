import { check, number } from './surface.js'
import { analysisEdit } from './analysis-fields.js'
import { rulerData, defaultScale, measureData, selectionMeasurements } from './measurements.js'
import { project } from './projective.js'

const copy = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]))
const valid = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.max(Math.abs(x), Math.abs(y)) <= 1e7
const index = (i, list) => number(i, 0, list.length - 1, true)
const position = (o) => {
  check(valid(o.x, o.y), '请指定有效的 x 和 y 坐标')
  return { x: o.x, y: o.y }
}
const integer = (x, y) => ({ x: Math.round(x), y: Math.round(y) })
function notes(d, o) {
  const list = (d.notes || []).slice()
  if (o.action === 'clear') return []
  const i = o.action === 'add' ? list.length : index(o.index, list)
  if (o.action === 'delete') {
    list.splice(i, 1)
    return list
  }
  const old = list[i]
  if (!old) position(o)
  if (old?.kind === 'sound') check(o.text === undefined, '声音注释仅能移动或修改属性')
  const { x, y } = integer(o.x ?? old?.x, o.y ?? old?.y)
  let popup
  if (o.popup) popup = { ...o.popup, ...integer(o.popup.x, o.popup.y) }
  else if (old) popup = { ...old.popup, x: old.popup.x + x - old.x, y: old.popup.y + y - old.y }
  else popup = { x: x + 18, y: y + 12, width: 240, height: 140 }
  const params = copy(o, ['text', 'author', 'name', 'date', 'color', 'open'])
  for (const key of ['author', 'name', 'date'])
    if (params[key] != null)
      check(new TextEncoder().encode(params[key]).length <= 255, '作者、注释名或日期超过 255 字节')
  if (params.color) params.color = params.color.toLowerCase()
  if (params.text != null) params.text = params.text.replace(/\r\n?/g, '\n')
  list[i] = {
    ...(old || {
      kind: 'text',
      text: '',
      width: 16,
      height: 20,
      author: '',
      name: '',
      date: '',
      color: '#ffff83',
      open: true,
    }),
    ...params,
    x,
    y,
    popup,
  }
  check(list.length <= 10000, '最多保留 10000 条注释')
  return list
}
function groupInfo(o) {
  const info = copy(o, ['name', 'color', 'size', 'fontSize', 'visible'])
  if (info.color) info.color = info.color.toLowerCase()
  if (info.name != null) check(info.name.trim(), '计数组名称不能为空')
  return info
}
function counts(d, o) {
  const groups = (d.countGroups || []).slice()
  if (o.action === 'clearAll') return []
  const create = o.action === 'newGroup' || (!groups.length && ['add', 'fromSelection'].includes(o.action))
  if (create) {
    check(groups.length < 1024, '最多建立 1024 个计数组')
    check(o.group == null || o.group === groups.length, '新计数组将添加到末尾')
    groups.push({
      name: '计数组 ' + (groups.length + 1),
      visible: true,
      color: '#42ebd2',
      size: 3,
      fontSize: 14,
      ...groupInfo(o),
      points: [],
    })
  }
  const j = create ? groups.length - 1 : index(o.group ?? 0, groups)
  if (o.action === 'deleteGroup') {
    groups.splice(j, 1)
    return groups
  }
  if (o.action === 'moveGroup') {
    const to = index(o.to, groups)
    groups.splice(to, 0, groups.splice(j, 1)[0])
    return groups
  }
  const old = groups[j]
  let points = old.points.slice()
  if (o.action === 'clear') points = []
  if (o.action === 'move') {
    const i = index(o.index, points)
    points[i] = { ...points[i], ...position(o) }
  }
  if (o.action === 'delete') points.splice(index(o.index, points), 1)
  if (o.action === 'fromSelection') {
    const { objects } = selectionMeasurements(d, o, d.measureScale, false)
    for (const object of objects) points.push({ x: object.markerX, y: object.markerY })
  }
  if (o.action === 'add' || (o.action === 'newGroup' && (o.points || o.x != null || o.y != null))) {
    check(!o.points || (o.x == null && o.y == null), '请选择一组点或单个坐标')
    points.push(...(o.points || [position(o)]))
  }
  groups[j] = { ...old, ...(o.action === 'setGroup' ? groupInfo(o) : {}), points }
  check(points.length <= 65535 && groups.reduce((n, g) => n + g.points.length, 0) <= 100000, '计数点总数过多')
  return groups
}
const legacySamples = (source) => (source?.[1038] && !source[1073]) || source?.[1073]?.version === 1
function samplePoint(p, source) {
  const legacy = legacySamples(source)
  const round = legacy ? (v) => Math.round(v * 32) / 32 : Math.fround
  const depth = legacy ? 1 : p.depth
  return { ...p, x: round(p.x), y: round(p.y), depth }
}
function samplers(d, o) {
  const list = (d.samplers || []).slice()
  if (o.action === 'clear') return []
  const i = o.action === 'add' ? list.length : index(o.index, list)
  if (o.action === 'delete') {
    list.splice(i, 1)
    return list
  }
  if (!list[i]) {
    position(o)
    check(list.length < 10, '最多可新建 10 个颜色取样点')
  }
  const defaults = { colorSpace: -1, depth: legacySamples(d.samplerSource) ? 1 : 8 }
  const item = { ...defaults, ...list[i], ...copy(o, ['x', 'y', 'colorSpace', 'depth']) }
  list[i] = samplePoint(item, d.samplerSource)
  check(item.depth === list[i].depth, '旧版取样器记录不支持改变读数深度')
  return list
}
function measurements(d, o) {
  switch (o.action) {
    case 'scale':
      check(o.scale, '请指定像素长度、实际长度和单位')
      return { measureScale: o.scale }
    case 'ruler':
      rulerData(o.points, d.measureScale)
      return { rulerPoints: o.points }
    case 'clearRuler':
      return { rulerPoints: undefined }
    case 'resetScale':
      return { measureScale: undefined }
    case 'clearLog':
      return { measureLog: [] }
  }
  const list = (d.measureLog || []).slice()
  if (o.action === 'record') {
    check(o.kind, '请选择测量对象')
    const scale = o.scale || d.measureScale || defaultScale
    const rows = measureData(d, o)
    check(rows.length + list.length <= 20000, '日志已满，请导出后清空')
    const start = list.length + 1
    for (const row of rows)
      list.push({
        label: o.label || '测量 ' + start,
        date: o.date || '',
        document: o.document || '',
        scale,
        row,
      })
    check(JSON.stringify(list).length < 16 * 1024 * 1024, '日志已满，请导出后清空')
  } else {
    const i = index(o.index, list)
    if (o.action === 'delete') list.splice(i, 1)
    if (o.action === 'rename') {
      check(o.label?.trim(), '请输入测量名称')
      list[i] = { ...list[i], label: o.label }
    }
  }
  return { measureLog: list }
}
const touch = (d, key) => {
  d.analysisChanged = { ...d.analysisChanged, [key]: true }
  d.dirty = true
}
export function editAnalysis(d, input) {
  const o = analysisEdit(input),
    key = o.op
  check(!d.analysisProtected?.[key], d.analysisProtected?.[key])
  if (key === 'note') d.notes = notes(d, o)
  if (key === 'count') d.countGroups = counts(d, o)
  if (key === 'sampler') d.samplers = samplers(d, o)
  if (key === 'measurement') Object.assign(d, measurements(d, o))
  touch(d, key)
}
function projectPoint(m, p) {
  const [x, y] = project(m, p.x, p.y)
  check(valid(x, y), '测量点移动到支持范围之外')
  return { ...p, x, y }
}
export function transformAnalysis(d, m) {
  if (d.notes?.length) {
    d.notes = d.notes.map((p) => {
      const a = projectPoint(m, p),
        { x, y } = integer(a.x, a.y)
      return { ...p, x, y, popup: { ...p.popup, x: p.popup.x + x - p.x, y: p.popup.y + y - p.y } }
    })
    touch(d, 'note')
  }
  if (d.countGroups?.some((g) => g.points.length)) {
    d.countGroups = d.countGroups.map((g) => ({ ...g, points: g.points.map((p) => projectPoint(m, p)) }))
    touch(d, 'count')
  }
  if (d.samplers?.length) {
    d.samplers = d.samplers.map((p) => samplePoint(projectPoint(m, p), d.samplerSource))
    touch(d, 'sampler')
  }
  const a = Math.hypot(m[0], m[3]),
    b = Math.hypot(m[1], m[4])
  if (d.measureScale && Math.abs(a - 1) > 1e-7 && Math.abs(a - b) < 1e-6 && !m[6] && !m[7]) {
    d.measureScale = { ...d.measureScale, pixels: number(d.measureScale.pixels * a, 0.000001, 1e9) }
    touch(d, 'measurement')
  }
  if (d.measureScale && Math.abs(a - b) >= 1e-6)
    d.compatibility = {
      ...d.compatibility,
      warnings: [...d.compatibility.warnings, '非等比变换后请重新设置测量比例。'],
    }
  if (d.rulerPoints) {
    d.rulerPoints = d.rulerPoints.map((p) => projectPoint(m, p))
    touch(d, 'measurement')
  }
}
