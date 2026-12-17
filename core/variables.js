import { variableLayout } from './variable-fit.js'
import { check } from './surface.js'
import {
  columns,
  bindingFor,
  variableName,
  dataSetName,
  orderedRows,
  importVariableTable,
} from './variable-table.js'
import { variableFiles, matchMaterial, replaceVariableImage, targetBox } from './variable-image.js'
import { dataSetBytes, bindingBytes } from './variable-xml.js'

const empty = () => ({ bindings: [], sets: [], frames: {} })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function fits(l, type) {
  return l && (type === 'visibility' || l.type === type)
}
function usable(d, l) {
  return !!l && (!d.missingVariableIds?.includes(l.id) || l.nativeId)
}
export function variableInfo(d, all, details = false) {
  const { bindings, sets, frames } = d.variables || empty()
  if (!details && !bindings.length && !d.variableWarning) return
  const byId = new Map(all.map((l) => [l.id, l]))
  const list = bindings.map((b) => {
    const l = byId.get(b.id)
    const problem = !usable(d, l) ? '找不到原图层' : !fits(l, b.type) ? '图层类型已改变' : undefined
    const frame = !problem && b.type === 'pixel' ? targetBox(l, frames[b.id], d) : undefined
    return { ...b, layer: l?.name, frame, problem }
  })
  return {
    warning: d.variableWarning,
    bindings: list,
    columns: columns(bindings).size,
    count: sets.length,
    ...(details ? { sets, files: variableFiles({ bindings }, sets) } : {}),
    unresolved: list.filter((x) => x.problem).length,
  }
}
function defaults(d, bindings, api) {
  const data = {}
  for (const b of bindings) {
    if (Object.hasOwn(data, b.name)) continue
    const l = api.locate(d, b.id).l
    data[b.name] = b.type === 'visibility' ? !l.hidden : b.type === 'text' ? (l.text?.text ?? '') : ''
  }
  return data
}
export function variableDefaults(d, all) {
  const lookup = new Map(all.map((l) => [l.id, l]))
  return defaults(d, d.variables?.bindings || [], { locate: (_, id) => ({ l: lookup.get(id) || {} }) })
}
function commit(d, bindings, sets, frames) {
  const old = d.variables || empty()
  const next = { bindings, sets, frames }
  const changes = { ...d.variableChanges }
  let changed = false
  for (const k of Object.keys(next))
    if (next[k] !== old[k] && !same(next[k], old[k])) changes[k] = changed = true
  if (!bindings.length && old.bindings.length) changes.sets = changes.frames = changed = true
  if (changed) {
    if (changes.bindings) bindingBytes(bindings)
    if (changes.sets) dataSetBytes(sets, d.variableDataPath)
    d.variableChanges = changes
    d.dirty = true
    d.variables = next
  }
}
function changeBindings(d, op, api) {
  const old = d.variables || empty(),
    frames = { ...old.frames }
  let bindings = [...old.bindings],
    sets = old.sets
  let rename
  const find = (id, type) => bindings.findIndex((b) => b.type === type && b.id === id)
  if (op.action === 'define' || op.action === 'relink') {
    const index = find(op.action === 'define' ? op.id : op.sourceId, op.type)
    const previous = bindings[index]
    if (op.action === 'relink') {
      check(previous, '找不到要重连的变量')
      check(find(op.id, op.type) < 0, '目标图层已定义同类型变量')
      if (op.type === 'pixel') delete frames[op.sourceId]
    }
    const layer = api.locate(d, op.id).l
    const inherit = { ...previous, ...op }
    if (op.method !== undefined && !['fill', 'asIs'].includes(op.method) && op.clip === undefined)
      inherit.clip = false
    const b = bindingFor(inherit)
    check(fits(layer, b.type), '图层类型和变量不匹配，请选择相应的文字或像素图层')
    if (b.type === 'pixel') {
      if (op.resetFrame) delete frames[b.id]
    }
    if (index < 0) bindings.push(b)
    else {
      bindings[index] = b
      if (b.name !== previous.name) rename = [previous.name, b.name]
    }
  } else if (op.action === 'unbind') {
    const i = find(op.id, op.type)
    check(i >= 0, '图层上没有此变量')
    if (op.type === 'pixel') delete frames[op.id]
    bindings.splice(i, 1)
  } else if (op.action === 'rename') {
    const name = variableName(op.newName)
    check(
      bindings.some((b) => b.name === op.name),
      '找不到变量',
    )
    check(!bindings.some((b) => b.name === name), '变量名重复')
    bindings = bindings.map((b) => (b.name === op.name ? { ...b, name } : b))
    rename = [op.name, name]
  } else if (op.action === 'clear') {
    check(bindings.length, '没有变量可清除')
    commit(d, [], [], {})
    return
  } else throw Error('未知变量操作')
  const spec = columns(bindings)
  const known = new Map(api.flatten(d.layers).map((l) => [l.id, l]))
  for (const b of bindings) {
    const l = known.get(b.id)
    if (l && !l.nativeId && l.source != null && usable(d, l)) {
      api.mark(l, 'identity')
      d.layersChanged = true
    }
  }
  if (!bindings.length) sets = []
  else if (sets.length) {
    const defaultValue = variableDefaults({ ...d, variables: { bindings } }, [...known.values()])
    sets = sets.map(({ name, values }) => ({
      name,
      values: Object.fromEntries(
        [...spec.keys()].map((k) => {
          const from = Object.hasOwn(values, k) ? k : rename && rename[1] === k ? rename[0] : k
          return [k, values[from] ?? defaultValue[k]]
        }),
      ),
    }))
    sets = orderedRows(bindings, sets)
  }
  commit(d, bindings, sets, frames)
}
function applyValues(d, op, api, session) {
  const { bindings, sets, frames: old } = d.variables
  const frames = { ...old }
  const row = sets.find((r) => r.name === op.name)
  check(row, '找不到数据组 · ' + op.name)
  const assets = new Map(session?.variableAssets || [])
  for (const [key, id] of Object.entries(op.sourceLayers || {})) {
    const l = api.locate(d, id).l
    check(l.canvas, '替换来源需要有像素的图层 · ' + key)
    check(!assets.has(key), '图片来源重复 · ' + key)
    assets.set(key, l.canvas)
  }
  const selected = matchMaterial(variableFiles(d.variables, sets), assets)
  const values = row.values
  // Validate all materials before touching a single layer. One command creates
  // one history state even when many layers share the same variable.
  for (const b of bindings) {
    const l = api.locate(d, b.id).l
    check(usable(d, l) && fits(l, b.type), '请重连变量 · ' + b.name)
    if (b.type !== 'pixel' || !values[b.name]) continue
    check(selected.has(values[b.name]), '请提供替换图片 · ' + values[b.name])
  }
  for (const b of bindings) {
    const value = values[b.name]
    const l = api.locate(d, b.id).l
    if (b.type === 'visibility') {
      if (!!l.hidden === value) api.applyOperation(d, { op: 'set', id: b.id, visible: value }, session)
    } else if (b.type === 'text') {
      if (l.text.text !== value) {
        check(value.length > 0, '文字变量不能为空，请用可见性变量隐藏图层 · ' + b.name)
        const layout = session?.variableFit
          ? variableLayout(d, b, l.text, value, session.variableFit, session.notes)
          : undefined
        if (layout) check(!l.protected?.position, '请解锁文字图层的位置 · ' + l.name)
        api.applyOperation(d, { op: 'editText', id: b.id, text: value, ...layout }, session)
      }
    } else if (value) {
      const frame = targetBox(l, old[b.id], d)
      const updated = replaceVariableImage(d, l, b, selected.get(value), frame, api.mark)
      if (updated) frames[b.id] = updated
      else delete frames[b.id]
    }
  }
  commit(d, bindings, sets, frames)
}
function changeSets(d, op, api, session) {
  const { bindings, sets, frames } = d.variables || empty()
  check(bindings.length, '请先定义变量')
  if (op.action === 'apply') return applyValues(d, op, api, session)
  let rows = [...sets]
  const i = rows.findIndex((r) => r.name === op.name)
  if (op.action === 'import')
    rows = importVariableTable(bindings, op.table, {
      firstColumn: op.firstColumn,
      existing: op.append ? sets : [],
    })
  else if (op.action === 'clear') rows = []
  else if (op.action === 'set') {
    const name = dataSetName(op.name)
    const previous =
      i >= 0
        ? rows[i].values
        : op.from
          ? rows.find((r) => r.name === op.from)?.values
          : defaults(d, bindings, api)
    check(previous, '未找到要复制的数据组')
    if (op.values != null) check(typeof op.values === 'object' && !Array.isArray(op.values), '变量值应为对象')
    rows[i < 0 ? rows.length : i] = { name, values: { ...previous, ...op.values } }
  } else {
    check(i >= 0, '找不到数据组 · ' + op.name)
    if (op.action === 'remove') rows.splice(i, 1)
    else if (op.action === 'rename') rows[i] = { ...rows[i], name: dataSetName(op.newName) }
    else if (op.action === 'move') {
      check(Number.isInteger(op.index) && op.index >= 0 && op.index < rows.length, '数据组位置无效')
      rows.splice(op.index, 0, ...rows.splice(i, 1))
    } else throw Error('未知数据组操作')
  }
  commit(d, bindings, orderedRows(bindings, rows), frames)
}
export function variableCommand(d, op, api, session) {
  check(d.compatibility.editable && !d.fixedChannels, '需要可编辑的分层文档')
  check(!d.variableWarning, d.variableWarning)
  if (op.op === 'variable') changeBindings(d, op, api)
  else changeSets(d, op, api, session)
}
