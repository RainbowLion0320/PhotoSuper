import { actionFormat, actionValues, scalar, slotKey } from './action-format.js'
import { z } from 'zod'
import { check } from './surface.js'
import { mapReferences } from './references.js'
import { operationSchema, needsProject } from '../cli/operation-guide.js'

const config = z.strictObject(actionValues)
const forbidden = new Set(['__proto__', 'constructor', 'prototype'])
function verify(ok, message) {
  if (!ok) throw Object.assign(Error(message), { code: 'INVALID_ACTION' })
}
function parsed(schema, item) {
  const result = schema.safeParse(item)
  if (result.success) return result.data
  throw Object.assign(
    Error(
      result.error.issues
        .slice(0, 3)
        .map((x) => (x.path.join('.') || '动作') + ' · ' + x.message)
        .join('、'),
    ),
    { code: 'INVALID_ACTION' },
  )
}
function walk(value, params, registry, depth = 0) {
  verify(depth < 64, '动作嵌套过深')
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((x) => walk(x, params, registry, depth + 1))
  if (Object.hasOwn(value, '$param')) {
    const key = parsed(slotKey, value.$param)
    verify(Object.hasOwn(value, 'default') && Object.keys(value).length === 2, '参数需要 $param 和 default')
    const initial = parsed(scalar, value.default)
    if (registry.has(key)) verify(registry.get(key) === initial, '参数默认值不一致 · ' + key)
    else registry.set(key, initial)
    const next = Object.hasOwn(params, key) ? params[key] : initial
    verify(typeof next === typeof initial, '参数类型不一致 · ' + key)
    return next
  }
  const entries = Object.entries(value)
  verify(
    entries.every(([k]) => !forbidden.has(k)),
    '不支持的属性名',
  )
  return Object.fromEntries(entries.map(([k, v]) => [k, walk(v, params, registry, depth + 1)]))
}

function checkedOperation(op, allowFiles, depth = 0) {
  verify(depth <= 12, '智能对象嵌套过深')
  verify(typeof op?.op === 'string', '步骤需要 op')
  if (!allowFiles) {
    verify(
      !Object.keys(op).some((key) => needsProject(op.op, key)) && !op.liquify?.mesh,
      '此步骤需要读取项目文件 · ' + op.op,
    )
  }
  const valid = parsed(operationSchema(op.op), op)
  if (valid.op === 'editContents')
    valid.ops = valid.ops.map((child) => checkedOperation(child, allowFiles, depth + 1))
  return valid
}
function parseStep(step, registry, params, files) {
  const raw = step.operation
  verify(+!!raw + +!!step.unavailable + +!!step.pause === 1, '每一步需要一个编辑命令、停顿提示或未转译说明')
  if (step.pause) verify(!!step.note, '暂停步骤需要提示')
  if (step.unavailable || step.pause) return null
  verify(typeof raw.op === 'string', '操作名称不能使用变量')
  const operation = walk(raw, params, registry)
  // Do not place parameters into the identifier fields. Otherwise user text
  // such as "$1" could redirect an edit to the wrong layer.
  mapReferences(raw, (value) => {
    verify(typeof value === 'string' || typeof value === 'number', '图层引用不能使用参数')
    return value
  })
  const sample = mapReferences(operation, (value) => {
    if (typeof value !== 'string' || !value.startsWith('@')) return value
    parsed(slotKey, value.slice(1))
    return 1
  })
  checkedOperation(sample, files)
  return operation
}
export function analyzeAction(input) {
  let raw = input
  if (typeof raw === 'string') {
    verify(raw.length <= 2_000_000, '动作文件过大')
    try {
      raw = JSON.parse(raw.replace(/^\uFEFF/, ''))
    } catch {
      throw Error('无法读取动作 JSON')
    }
  }
  if (Array.isArray(raw))
    raw = { version: 1, name: '导入操作', steps: raw.map((operation) => ({ operation })) }
  const action = parsed(actionFormat, raw)
  verify(action.steps.length || action.atn, '动作至少需要一步')
  verify(JSON.stringify(action).length <= 2_000_000, '单个动作超过 200 万字符')
  const registry = new Map(),
    used = new Set()
  const targets = action.targets || {}
  verify(!Object.hasOwn(targets, 'active'), 'active 保留给当前图层')
  let project = false
  for (const [index, step] of action.steps.entries()) {
    try {
      const op = parseStep(step, registry, {}, true)
      if (!op) continue
      mapReferences(op, (ref, field) => {
        if (typeof ref === 'string' && ref.startsWith('@')) {
          const key = ref.slice(1)
          verify(!field.startsWith('slice'), '切片需要数值 ID 或之前步骤的结果')
          verify(key === 'active' || Object.hasOwn(targets, key), '没有定义图层引用 ' + ref)
          used.add(key)
        }
        if (typeof ref === 'string' && /^\$\d+$/.test(ref))
          verify(Number(ref.slice(1)) <= index, '只能引用之前步骤的结果 · ' + ref)
        return ref
      })
      try {
        checkedOperation(
          mapReferences(op, (ref) => (typeof ref === 'string' && ref.startsWith('@') ? 1 : ref)),
          false,
        )
      } catch {
        project = true
      }
    } catch (e) {
      throw Object.assign(Error('动作第 ' + (index + 1) + ' 步 · ' + e.message), { code: 'INVALID_ACTION' })
    }
  }
  return { action, params: Object.fromEntries(registry), slots: [...used], project }
}

export function layerPaths(doc) {
  const entries = []
  function walk(layers, path) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i],
        segments = [...path, l.name]
      entries.push({ id: l.id, path: segments, type: l.type })
      if (l.children) walk(l.children, segments)
    }
  }
  walk(doc.layers, [])
  return entries
}
export function targetCandidates(layers, target) {
  const matches = layers.filter((l) => !target.type || l.type === target.type)
  const selection = matches.filter(
    (l) => target.path.length === l.path.length && l.path.every((name, i) => name === target.path[i]),
  )
  if (selection.length || target.path.length > 1) return selection
  return matches.filter((l) => l.path.at(-1) === target.path[0])
}
export function resolveTarget(layers, target, binding) {
  const candidates =
    binding != null
      ? layers.filter((l) => l.id === binding && (!target.type || l.type === target.type))
      : targetCandidates(layers, target)
  const name = target.path.join(' / ')
  verify(candidates.length > 0, '找不到对应图层 · ' + name)
  verify(candidates.length === 1, '找到多个同名图层，请指定目标 ID · ' + name)
  return candidates[0].id
}
export function compileAction(source, doc, values = {}, options = {}) {
  const { action, params: defaults, slots } = analyzeAction(source)
  const { params = {}, targets = {}, active, acknowledge = false } = parsed(config, values)
  for (const key of Object.keys(params)) verify(Object.hasOwn(defaults, key), '未知参数 · ' + key)
  for (const key of Object.keys(targets))
    verify(key !== 'active' && slots.includes(key), '未知图层绑定 · ' + key)
  const layers = layerPaths(doc),
    bindings = new Map(),
    registry = new Map()
  const ops = [],
    indexMap = new Map(),
    positions = []
  verify(action.steps.length, '没有启用的编辑步骤')
  const end = options.through ?? action.steps.length
  verify(Number.isInteger(end) && end > 0 && end <= action.steps.length, '动作停止位置无效')
  for (const [index, step] of action.steps.slice(0, end).entries()) {
    if (step.disabled) continue
    try {
      verify(!step.unavailable, '未支持的步骤 · ' + step.unavailable)
      if (step.dialog || step.note)
        verify(acknowledge, '需要确认此步骤的参数或提示' + (step.note ? ' · ' + step.note : ''))
      if (step.pause) continue
      const item = parseStep(step, registry, params, !!options.allowFiles)
      const op = mapReferences(item, (ref) => {
        if (typeof ref !== 'string') return ref
        if (ref.startsWith('$') && ref !== '$base') {
          const number = Number(ref.slice(1))
          verify(indexMap.has(number), '所引用的步骤已停用 · ' + ref)
          return '$' + indexMap.get(number)
        }
        if (!ref.startsWith('@')) return ref
        const key = ref.slice(1)
        if (!bindings.has(key)) {
          if (key === 'active') {
            const id = active ?? doc.layers.at(-1)?.id
            verify(
              layers.some((l) => l.id === id),
              '当前图层无效',
            )
            bindings.set(key, id)
          } else bindings.set(key, resolveTarget(layers, action.targets[key], targets[key]))
        }
        return bindings.get(key)
      })
      ops.push(checkedOperation(op, !!options.allowFiles))
      positions.push(index + 1)
      indexMap.set(index + 1, ops.length)
    } catch (e) {
      throw Object.assign(Error('动作第 ' + (index + 1) + ' 步 · ' + e.message), { code: 'INVALID_ACTION' })
    }
  }
  verify(ops.length, '没有启用的编辑步骤')
  return { name: action.name, ops, positions, bindings: Object.fromEntries(bindings) }
}
export function rearrangeAction(source, order) {
  const { action } = analyzeAction(source)
  check(
    Array.isArray(order) &&
      new Set(order).size === order.length &&
      order.every((i) => Number.isInteger(i) && action.steps[i]),
    '无效的步骤顺序',
  )
  const steps = order.map((i) => {
    const step = action.steps[i]
    if (!step.operation) return step
    const operation = mapReferences(step.operation, (ref) => {
      if (typeof ref !== 'string' || !/^\$\d+$/.test(ref)) return ref
      const next = order.indexOf(Number(ref.slice(1)) - 1)
      check(next >= 0, '不能移除其他步骤引用的结果 · ' + ref)
      return '$' + (next + 1)
    })
    return { ...step, operation }
  })
  return analyzeAction({ ...action, steps }).action
}
