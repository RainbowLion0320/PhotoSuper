import { check } from './surface.js'
import { mapReferences, replayRequest } from './references.js'
import { analyzeAction, layerPaths } from './action-sequence.js'
import { operationSchema } from '../cli/operation-guide.js'

function portableCommand(command, document, hasSelectionStep, hasClipboard) {
  const op = { ...replayRequest(command) }
  if (op.op === 'select' && op.kind === 'coverage') throw Error('临时覆盖图没有可重放的选区命令')
  if (op.clip && !hasClipboard) throw Error('外部剪贴板不能随动作保存，请先录制拷贝')
  if (op.clip && hasClipboard) delete op.clip
  delete op.receipt
  if (op.op === 'select') {
    delete op.sourceEngine
    delete op.fallback
  }
  if (op.op === 'maskStroke') delete op.action
  if (op.op === 'clear') delete op.color
  if (
    (op.op === 'pixelFilter' && op.liveWhenSmart) ||
    op.op === 'smartFilter' ||
    op.op === 'smartTransform' ||
    op.op === 'filterMask' ||
    op.target === 'filterMask'
  )
    delete op.canvas
  if (op.op === 'transform' && op.copy == null) delete op.copy
  if (op.selection === document.selection && op.selection && hasSelectionStep) delete op.selection
  if (op.selection?.mask) throw Error('请从建立选区开始录制，以便保留边缘')
  if (op.op === 'image' || op.op === 'replaceSmart' || op.op === 'placeSmart')
    throw Error('请通过 JSON 指定项目素材路径')
  if (op.lookup) {
    check(
      /\.cube$/i.test(op.lookup.name) && op.lookup.bytes?.length <= 16000000,
      '较大查找表或其他格式请在动作中通过 library 引用',
    )
    op.settings = { ...op.settings, cube: new TextDecoder('utf-8', { fatal: true }).decode(op.lookup.bytes) }
    delete op.lookup
  }
  const schema = operationSchema(op.op)
  for (const key of Object.keys(op)) {
    if (op[key] == null) delete op[key]
    else check(Object.hasOwn(schema.shape, key), '未录制的内部参数 ' + key)
  }
  return JSON.parse(
    JSON.stringify(op, (key, item) => {
      check(
        !ArrayBuffer.isView(item) && !(item instanceof ArrayBuffer) && typeof item?.getContext !== 'function',
        '此操作需要当前文档的临时图像',
      )
      return item
    }),
  )
}
function initialState() {
  return { refs: new Map(), targets: {}, steps: [], selection: false, clipboard: false }
}
export class ActionRecorder {
  constructor(doc, id, name, set) {
    this.layers = new Map(layerPaths(doc).map((l) => [l.id, l]))
    this.source = doc
    this.active = id
    this.name = name
    this.set = set
    this.state = initialState()
    this.history = new WeakMap([[doc, this.state]])
  }
  get length() {
    return this.state.steps.length
  }
  get action() {
    const { targets, steps } = this.state
    return {
      name: this.name,
      version: 1,
      ...(this.set ? { set: this.set } : {}),
      ...(Object.keys(targets).length ? { targets } : {}),
      steps,
    }
  }
  seek(doc) {
    const state = this.history.get(doc)
    check(state, '已越过开始录制时的历史位置')
    this.state = state
  }
  capture(before, after, commands, results, label) {
    this.seek(before)
    const prev = this.state
    const next = { ...prev, targets: { ...prev.targets }, refs: new Map(prev.refs), steps: [...prev.steps] }
    const layerRef = (ref, field) => {
      if (field.startsWith('slice')) {
        return next.refs.get('slice-' + ref) ?? ref
      }
      if (next.refs.has(ref)) return next.refs.get(ref)
      if (ref === this.active) return '@active'
      const target = this.layers.get(ref)
      check(target, '图层不是最初的图层或已录制的结果')
      const name = 'layer' + (Object.keys(next.targets).length + 1)
      next.targets[name] = { path: target.path, type: target.type }
      next.refs.set(ref, '@' + name)
      return '@' + name
    }
    for (const [i, cmd] of commands.entries()) {
      const raw = portableCommand(cmd, before, next.selection, next.clipboard)
      const operation = mapReferences(raw, layerRef)
      next.steps.push({ label: label || operation.op, operation })
      if (raw.op === 'select') next.selection = true
      if (['cut', 'copy'].includes(raw.op)) next.clipboard = true
      const result = results[i]
      if (result != null) {
        const slice = raw.op === 'slice'
        const key = slice ? 'slice-' + result : result
        if ((slice || !this.layers.has(result)) && !next.refs.has(key))
          next.refs.set(key, '$' + next.steps.length)
      }
    }
    // Each complete GUI transaction corresponds to one history transition.
    // Preserve all prior steps if this transaction cannot be reproduced.
    const checked = analyzeAction({ ...this.action, targets: next.targets, steps: next.steps })
    check(!checked.project, '动作需要引用外部文件')
    this.state = next
    this.history.set(after, next)
    return this.action
  }
}
