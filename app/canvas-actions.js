import { openContents, sourceCanvas, filterCanvas, updateContents, prepareSmartLayers } from '../core/smart-contents.js'
import { prepareSubject } from '../core/subject.js'
import { userMask } from '../core/user-mask.js'
import { applyOperation, locate, snapshot } from '../core/document.js'
import { operationSchema, needsProject } from '../cli/operation-guide.js'
import { mapReferences, rememberRequest } from '../core/references.js'

function validateCanvasStep(o) {
  requireValue(o && typeof o.op === 'string', '每一步都需要 op 字段。')
  requireValue(!needsProject(o.op), '请先用编辑器置入图像或对象。控制台不会读取文件路径。')
  let schema
  try {
    schema = operationSchema(o.op)
  } catch {
    throw Error('未支持的操作 ' + o.op + '。可在操作查询中搜索名称。')
  }
  for (const key of Object.keys(o)) {
    requireValue(Object.hasOwn(schema.shape, key), '无法识别字段 ' + key)
    requireValue(!needsProject(o.op, key), '字段 ' + key + ' 需要项目文件，请使用 CLI 或 MCP。')
  }
  requireValue(!o.liquify?.mesh, '置换网格需要项目文件，请使用 CLI 或 MCP。')
  const checked = schema.safeParse(o)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    throw Error((issue.path.join('.') || o.op) + ' · ' + issue.message)
  }
  return checked.data
}

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

// Compile aliases into concrete IDs during the trial run. The host only receives
// validated operations. File input belongs to the scoped CLI/MCP workspace.
export async function trial(
  source,
  original,
  { decodeEmbedded, segment, action = false } = {},
  budget = { pixels: 0, steps: 0 },
  depth = 0,
) {
  requireValue(depth <= 12, '智能对象嵌套过深。')
  requireValue(source.length <= (action ? 2_000_000 : 120000), 'JSON 过长，请分批运行。')
  let commands
  try {
    commands = JSON.parse(source)
  } catch (error) {
    throw new Error('JSON 格式错误 · ' + error.message)
  }
  requireValue(
    Array.isArray(commands) && commands.length >= 1 && commands.length <= (action ? 256 : 64),
    action ? '动作需要 1 至 256 步' : '请输入包含 1 至 64 步操作的 JSON 数组。',
  )
  const doc = snapshot(original),
    clipboard = {},
    ids = []
  budget.steps += commands.length
  requireValue(budget.steps <= (action ? 1024 : 256), '嵌套操作过多，请分批预览。')
  const resolve = (value) => {
    const id =
      value === '$base'
        ? original.layers[0]?.id
        : typeof value === 'string' && /^\$[1-9]\d*$/.test(value)
          ? ids[Number(value.slice(1)) - 1]
          : value
    requireValue(Number.isSafeInteger(id) && id >= 0, '请填写有效的图层 ID 或引用之前的操作。')
    return id
  }
  const reserve = (area) => {
    budget.pixels += area
    requireValue(
      Number.isFinite(budget.pixels) && budget.pixels <= (action ? 320_000_000 : 64_000_000),
      '本批像素量过大，请分批预览。',
    )
  }
  for (let o of commands) {
    try {
      o = commands[ids.length] = mapReferences(validateCanvasStep(o), resolve)
      const request = o
      if (o.op === 'editText' || o.op === 'set')
        requireValue(Object.keys(o).length > 2, '请指定要修改的属性。')
      if ('erase' in o) requireValue(typeof o.erase === 'boolean', 'erase 应为布尔值。')
      if ('selection' in o)
        requireValue(
          o.selection &&
            Object.keys(o.selection).length === 4 &&
            ['x', 'y', 'width', 'height'].every((k) => Number.isInteger(o.selection[k])),
          '选区需要 x、y、width、height 四个整数。',
        )
      if (['gradient', 'gradientLayer'].includes(o.op) && o.line != null)
        requireValue(Array.isArray(o.line) && o.line.length === 4, '渐变需要 line 数组 [x1,y1,x2,y2]。')
      if (['stroke', 'retouch', 'maskStroke'].includes(o.op))
        requireValue(
          Array.isArray(o.points) &&
            o.points.length <= 10000 &&
            o.points.every((p) => Array.isArray(p) && p.length >= 2 && p.length <= 7),
          '笔迹需要一个坐标点数组。',
        )
      if (['rect', 'ellipse', 'mask', 'resizeLayer'].includes(o.op)) reserve(o.width * o.height)
      if (
        [
          'layer',
          'group',
          'mergeLayers',
          'reorder',
          'align',
          'distribute',
          'ungroup',
          'blending',
          'emptyGroup',
          'channel',
          'channelToMask',
          'maskStroke',
          'select',
          'maskFromSelection',
          'layerViaSelection',
          'contentScale',
          'convertMode',
          'colorTable',
          'colorProfile',
          'copy',
          'cut',
          'paste',
          'saveSelection',
        ].includes(o.op)
      )
        reserve(doc.width * doc.height)
      if (
        ['stroke', 'retouch', 'repair', 'clear', 'fill', 'bucket', 'strokeSelection', 'gradient'].includes(
          o.op,
        )
      ) {
        const l = locate(doc, o.id).l
        const w = Math.max(doc.width, l.left + (l.canvas?.width || 0)) - Math.min(0, l.left)
        const h = Math.max(doc.height, l.top + (l.canvas?.height || 0)) - Math.min(0, l.top)
        reserve(w * h)
      }
      if (['invertMask', 'filter'].includes(o.op)) {
        const target = locate(doc, o.id).l
        const canvas = o.op === 'filter' ? target.canvas : userMask(target)?.canvas
        if (canvas) reserve(canvas.width * canvas.height)
      }
      if (
        [
          'smartComp',
          'comp',
          'frame',
          'timeline',
          'artboard',
          'smartTransform',
          'smartFilter',
          'filterMask',
          'convertSmart',
          'smartToLayers',
          'pixelFilter',
          'editContents',
        ].includes(o.op)
      )
        reserve(doc.width * doc.height)
      if (
        (o.op === 'pixelFilter' && o.liveWhenSmart && locate(doc, o.id).l.type === 'smart') ||
        o.op === 'smartTransform' ||
        o.op === 'smartFilter' ||
        o.op === 'filterMask' ||
        (o.target === 'filterMask' && o.op !== 'copy')
      )
        o.canvas = await (o.op === 'smartTransform' ? sourceCanvas : filterCanvas)(
          doc,
          locate(doc, o.id).l,
          decodeEmbedded,
          true,
        )
      if (o.op === 'smartToLayers') await prepareSmartLayers(doc, locate(doc, o.id).l, decodeEmbedded)
      if (o.op === 'editContents') {
        requireValue(Array.isArray(o.ops), '需要子文档操作数组 ops。')
        const contents = await openContents(doc, locate(doc, o.id).l, decodeEmbedded)
        const nested = await trial(
          JSON.stringify(o.ops),
          contents.doc,
          { decodeEmbedded, segment, action },
          budget,
          depth + 1,
        )
        o = commands[ids.length] = updateContents(o.id, nested.doc, contents.file, o.scope)
      }
      if (o.op === 'select')
        o = commands[ids.length] = await prepareSubject(
          doc,
          o,
          o.id != null ? locate(doc, o.id).l : null,
          segment,
        )
      rememberRequest(o, request)
      const id = applyOperation(doc, o, clipboard)
      if (
        ['imageSize', 'canvasSize', 'rotateCanvas', 'crop', 'trim', 'revealAll', 'transform'].includes(o.op)
      )
        reserve(doc.width * doc.height)
      if (['text', 'editText', 'shape', 'editShape', 'gradientLayer', 'patternLayer'].includes(o.op)) {
        const c = locate(doc, id).l.canvas
        reserve(c.width * c.height)
      }
      ids.push(o.op === 'slice' ? doc.activeSlice : id)
    } catch (error) {
      throw new Error('第 ' + (ids.length + 1) + ' 步 · ' + error.message)
    }
  }
  return { doc, commands }
}
