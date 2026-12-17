import { check } from './surface.js'
import { stackRecipe, separateStack, storeStack } from './stack-resource.js'
import { stackSettings, stackLabels, renderStack } from './stack-statistics.js'
import { nativeStatistic, stackDescription } from './stack-native.js'
import { smartCanvas } from './smart-pixels.js'
import { sourceComp } from './layer-comps.js'
import { assetName, assetFormat, replaceSmart, renderSmart, cacheSource } from './smart.js'
import { extractAsset } from './linked-data.js'
import { applyOperation, flatten, locate, openDocument, saveDocument, snapshot } from './document.js'
import { verifySaved } from './audit.js'

// Only open a validated, self-contained recipe. The resource holds numbers
// and operation parameters. It never supplies file paths or script text.
export function stackSources(file) {
  const data = file.data
  const recipe = stackRecipe(data)
  const doc = openDocument(recipe ? separateStack(data, recipe) : data)
  if (recipe) {
    const result = doc.layers.find((l) => l.id === recipe.id)
    check(result?.type === 'pixel' && doc.layers.length > 1, '堆栈结果层与参数不一致')
    applyOperation(doc, { op: 'delete', id: recipe.id })
    for (const id of recipe.visible) {
      check(
        doc.layers.some((l) => l.id === id),
        '堆栈中的源图层已被移走，请检查智能对象',
      )
      applyOperation(doc, { op: 'set', id, visible: true })
    }
    doc.stackEdit = recipe.settings
  }
  return doc
}
export function stackedFile(input, settings, session) {
  const doc = snapshot(input)
  const options = stackSettings(settings)
  const visible = doc.layers.filter((l) => !l.hidden).map((l) => l.id)
  let id, canvas
  if (options.mode !== 'none') {
    const result = renderStack(doc, options)
    const { observations, clipped, count } = result
    canvas = result.canvas
    for (const id of visible) applyOperation(doc, { op: 'set', id, visible: false })
    id = applyOperation(doc, { op: 'image', x: 0, y: 0, canvas, name: '统计 · ' + stackLabels[options.mode] })
    if (session) session.stack = { ...options, observations, count, clipped, storage: 'layered' }
  } else if (session) session.stack = { mode: 'none' }
  let data = saveDocument(doc)
  if (id != null) data = storeStack(data, id, visible, options)
  const copy = verifySaved(doc, data)
  if (id != null) check(stackRecipe(data)?.id === id, '堆栈写回检查失败')
  return { data, canvas: canvas || smartCanvas(copy), resolution: doc.resolution, psb: copy.psb }
}
export function stackStorage(o, options, existingRecipe = false) {
  check(o.storage === undefined || ['auto', 'photoshop', 'layered'].includes(o.storage), '未知堆栈存储方式')
  if (options.mode === 'none') return 'none'
  if (o.storage === 'layered' || (existingRecipe && o.storage === undefined)) return 'layered'
  if (nativeStatistic(options)) return 'photoshop'
  check(o.storage !== 'photoshop', 'Photoshop 原生堆栈需要标准模式、增益 1 和偏移量 0，请改用自动或分层结果')
  return 'layered'
}

function nativeMode(doc, current, file, source, options, o, mark, session) {
  const mode = options.mode === 'none' ? undefined : options.mode
  const layers =
    o.scope === 'all' ? flatten(doc.layers).filter((l) => l.placedLayer?.id === file.id) : [current]
  check(!file.assetLockedState, '此素材由资源库锁定')
  for (const l of layers) {
    const p = l.placedLayer
    check(!l.locked && !l.protected?.composite, '关联图层「' + l.name + '」已锁定')
    check(!p.external && sourceComp(p) <= 0, '关联实例需要使用嵌入内容和默认图层复合')
    check(p.type === 'raster' || p.stackMode, '关联实例包含无法安全编辑的渲染参数')
    check(!p.filter || !doc.filterStoreProtected, '关联实例的智能滤镜缓存受保护')
  }
  const result = mode ? renderStack(source, options, { native: true }) : null
  const canvas = result ? result.canvas : smartCanvas(source)
  for (const l of layers) {
    const p = (l.placedLayer = { ...l.placedLayer, type: mode ? 'image stack' : 'raster' })
    if (mode) {
      p.imported = true
      p.stackMode = mode
    } else {
      delete p.imported
      delete p.stackMode
    }
    cacheSource(file, canvas, p)
    Object.assign(l, renderSmart(doc, l, canvas, o))
    mark(l, 'smartStack', 'pixels')
  }
  if (session) {
    if (result) {
      const { observations, count, clipped } = result
      session.stack = {
        ...options,
        storage: 'photoshop',
        observations,
        count,
        clipped,
        ...(result.warning && { warning: result.warning }),
      }
    } else session.stack = { mode: 'none' }
  }
}
export function stackMode(doc, o, mark, session) {
  const l = locate(doc, o.id).l
  let file = extractAsset(doc, l)
  check(!o.scope || ['all', 'instance'].includes(o.scope), '请选择当前实例或全部关联实例')
  check(!l.placedLayer.external, '请先嵌入链接的对象')
  check(sourceComp(l.placedLayer) <= 0, '请将智能对象图层复合切换到默认状态')
  const original = stackDescription(l.placedLayer)
  check(!original?.error, original?.error)
  check(['psd', 'psb'].includes(assetFormat(file)), '请先将照片图层一起转换为智能对象')
  const source = stackSources(file)
  check(source.compatibility.editable, '智能对象内容受保护')
  check(source.stackEdit || original || o.mode !== 'none', '智能对象尚未启用堆栈模式')
  const settings = stackSettings(o)
  const storage = stackStorage(o, settings, !!source.stackEdit)
  const native = storage === 'photoshop' || (storage === 'none' && original)
  const scope = o.scope ?? (native || original ? 'instance' : 'all')
  if (!native || source.stackEdit) {
    // Only recipe conversions need to rewrite the child. An instance-only
    // conversion forks the old child so related placements stay intact.
    const product = stackedFile(source, native ? { mode: 'none' } : settings, session)
    replaceSmart(
      doc,
      l,
      flatten(doc.layers),
      {
        ...product,
        filename: assetName(file),
        scope,
        op: 'replaceSmart',
        removeStack: true,
      },
      mark,
    )
    file = extractAsset(doc, l)
  }
  if (native) nativeMode(doc, l, file, source, settings, o, mark, session)
  doc.recompose = doc.dirty = doc.layersChanged = true
  return l.id
}
