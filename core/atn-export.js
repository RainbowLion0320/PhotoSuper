import { check } from './surface.js'
import { analyzeAction } from './action-sequence.js'
import { atnBytes, readAtn, writeAtn } from './atn-file.js'
import { translateAtn } from './atn-import.js'
import { anchors } from './geometry-plan.js'
import {
  stackClasses,
  atnFilters,
  atnColors,
  blends,
  units,
  interpolation,
  ordinals,
  reverse,
  selectKinds,
  modifySelection,
} from './atn-dictionary.js'

const field = (key, type, value) => (value == null ? null : { key, type, value })
const text = (key, v) => field(key, 'TEXT', v)
const bool = (key, v) => field(key, 'bool', v)
const integer = (key, v) => {
  check(v == null || Number.isInteger(v), '此项需要整数')
  return field(key, 'long', v)
}
function en(key, category, value) {
  return value ? field(key, 'enum', { category, key: value }) : null
}
const measure = (key, value, unit = '#Pxl') => (value == null ? null : field(key, 'UntF', { unit, value }))
const object = (key, classId, ...items) => field(key, 'Objc', { classId, items: items.filter(Boolean) })
const reference = (key, classId, kind, rest) => field(key, 'obj ', [{ kind, classId, ...rest }])
const ordinal = (key, classId, value) => reference(key, classId, 'Enmr', { category: 'Ordn', key: value })
const layer = () => ordinal('null', 'Lyr ', 'Trgt')
const selection = () => reference('null', 'Chnl', 'prop', { key: 'fsel' })
const draw = (event, label, classId, ...fields) => {
  const items = fields.filter(Boolean)
  return {
    event,
    label,
    format: 'TEXT',
    mode: items.length ? 0 : 2,
    descriptor: items.length ? { classId: classId ?? 'null', items } : null,
  }
}
const opt = (table, value) => {
  const key = reverse(table, value)
  check(key, '无法导出选项 · ' + value)
  return key
}
const resampling = (v) => v && en('Intr', 'Intp', opt(interpolation, v))
const unitId = (v) => opt(units, v || 'pixels')
const point = (key, dx, dy, u = '#Pxl') => object(key, 'Ofst', measure('Hrzn', dx, u), measure('Vrtc', dy, u))
function only(o, keys) {
  for (const k of Object.keys(o)) check(keys.includes(k), '此项无法写入 ATN · ' + k)
}

function filter(o) {
  const row = Object.entries(atnFilters).find(([, v]) => v[1] === o.kind)
  check(row, '暂不能导出该滤镜')
  const [event, [classId, , spec = {}]] = row
  const p = o.params ?? {}
  only(p, Object.keys(spec))
  const items = Object.entries(spec).map(([name, [key, u]]) => {
    check(Number.isFinite(p[name]), '请明确设置滤镜参数 · ' + name)
    return u === 'long' ? integer(key, p[name]) : measure(key, p[name], u)
  })
  const label = o.kind.replace(/\b[a-z]/g, (c) => c.toUpperCase())
  return draw(event, label, classId, ...items)
}
function select(o) {
  const kind = o.kind
  if (reverse(selectKinds, kind)) {
    only(o, ['op', 'kind'])
    return draw('set', 'Set', 'setd', selection(), en('T   ', 'Ordn', opt(selectKinds, kind)))
  }
  if (kind === 'invert') {
    only(o, ['op', 'kind'])
    return draw('inverse', 'Inverse')
  }
  if (['ellipse', 'rectangle'].includes(kind)) {
    only(o, ['op', 'kind', 'mode', 'unit', 'x', 'y', 'width', 'height', 'feather', 'antialias'])
    check(
      (!o.mode || o.mode === 'replace') && [o.x, o.y, o.width, o.height].every(Number.isFinite),
      '需要完整的替换选区边界',
    )
    const u = unitId(o.unit)
    return draw(
      'set',
      'Set',
      'setd',
      selection(),
      object(
        'T   ',
        kind === 'rectangle' ? 'Rctn' : 'Elps',
        measure('Top ', o.y, u),
        measure('Left', o.x, u),
        measure('Btom', o.y + o.height, u),
        measure('Rght', o.x + o.width, u),
      ),
      measure('Fthr', o.feather),
      bool('AntA', o.antialias),
    )
  }
  if (kind === 'transparency' || kind === 'mask') {
    only(o, ['op', 'kind', 'id'])
    return draw(
      'set',
      'Set',
      'setd',
      selection(),
      reference('T   ', 'Chnl', 'Enmr', { category: 'Chnl', key: kind === 'transparency' ? 'Trsp' : 'Msk ' }),
    )
  }
  if (reverse(modifySelection, kind)) {
    only(o, ['op', 'kind', 'edges', 'radius'])
    check(o.radius != null, '缺少选区半径')
    return draw(
      opt(modifySelection, kind),
      kind[0].toUpperCase() + kind.slice(1),
      null,
      measure(kind === 'feather' ? 'Rds ' : 'By  ', o.radius),
      bool('selectionModifyEffectAtCanvasBounds', o.edges),
    )
  }
  throw Error('暂不能导出此种选区操作')
}
function set(o) {
  only(o, ['op', 'id', 'name', 'visible', 'blendMode', 'opacity', 'fillOpacity', 'clipping'])
  if ('visible' in o) {
    check(Object.keys(o).length === 3, '请将显示与其他图层属性分步录制')
    return draw(
      o.visible ? 'show' : 'hide',
      o.visible ? 'Show' : 'Hide',
      o.visible ? 'Shw ' : 'Hd  ',
      field('null', 'VlLs', [layer()]),
    )
  }
  if ('clipping' in o) {
    check(Object.keys(o).length === 3, '请单独录制剪贴操作')
    return o.clipping ? draw('groupEvent', 'Create Clipping Mask') : draw('ungroup', 'Release Clipping Mask')
  }
  const percent = (key, v) => (v == null ? null : measure(key, 100 * v, '#Prc'))
  return draw(
    'set',
    'Set',
    'setd',
    layer(),
    object(
      'T   ',
      'Lyr ',
      text('Nm  ', o.name),
      en('Md  ', 'BlnM', o.blendMode && opt(blends, o.blendMode)),
      percent('Opct', o.opacity),
      percent('Fill', o.fillOpacity),
    ),
  )
}
function movement(o) {
  only(o, [
    'op',
    'id',
    'ids',
    'matrix',
    'target',
    'offset',
    'offsetUnit',
    'scalePercent',
    'rotation',
    'flipX',
    'flipY',
    'interpolation',
  ])
  check(!o.target || o.target === 'layers', '只能导出图层变换')
  let delta = o.offset
  if (o.matrix) {
    check(!delta && o.matrix.slice(0, 4).join(',') === '1,0,0,1', '仅能导出平移矩阵')
    delta = o.matrix.slice(4)
  }
  const [x, y] = delta ?? [0, 0],
    u = unitId(o.offsetUnit)
  if (!o.scalePercent && !o.flipX && !o.flipY && !o.rotation && !o.interpolation) {
    return draw('move', 'Move', 'move', layer(), point('T   ', x, y, u))
  }
  const [sx, sy] = o.scalePercent ?? [100, 100]
  return draw(
    'transform',
    'Transform',
    'Trnf',
    layer(),
    en('FTcs', 'QCSt', 'Qcsa'),
    point('Ofst', x, y, u),
    measure('Wdth', sx * (o.flipX ? -1 : 1), '#Prc'),
    measure('Hght', sy * (o.flipY ? -1 : 1), '#Prc'),
    measure('Angl', o.rotation, '#Ang'),
    resampling(o.interpolation),
  )
}
function createStep(o, active) {
  if (o.id != null) check(o.id === active, '目标不是先前步骤选中的图层')
  if (o.ids != null) check(o.ids.length === 1 && o.ids[0] === active, '只能导出当前图层')
  if (o.above != null) check(o.above === active, '新图层需要插入当前图层上方')
  switch (o.op) {
    case 'targetLayer': {
      only(o, ['op', 'name', 'where', 'reveal', 'id'])
      check(!!o.name !== !!o.where, '请指定唯一目标')
      const ref = o.name
        ? reference('null', 'Lyr ', 'name', { value: o.name })
        : ordinal('null', 'Lyr ', opt(ordinals, o.where))
      return draw('select', 'Select', 'slct', ref, bool('MkVs', o.reveal ?? false))
    }
    case 'layer':
    case 'emptyGroup': {
      only(o, ['op', 'name', 'above'])
      const id = o.op === 'layer' ? 'Lyr ' : 'layerSection'
      return draw(
        'make',
        'Make',
        'Mk  ',
        reference('null', id, 'Clss'),
        o.name && object('Usng', id, text('Nm  ', o.name)),
      )
    }
    case 'duplicate':
      only(o, ['op', 'id', 'name', 'independent'])
      check(!o.independent, '独立智能对象副本不能写成普通复制')
      return draw('duplicate', 'Duplicate', 'Dplc', layer(), integer('Vrsn', 5), text('Nm  ', o.name))
    case 'delete':
      only(o, ['op', 'id'])
      return draw('delete', 'Delete', 'Dlt ', layer())
    case 'transform':
      return movement(o)
    case 'set':
      return set(o)
    case 'stackMode': {
      only(o, ['op', 'id', 'mode', 'scope', 'gain', 'offset', 'storage'])
      check(
        o.storage !== 'layered' && o.scope !== 'all' && (o.gain ?? 1) === 1 && (o.offset ?? 0) === 0,
        'ATN 仅支持当前实例的标准堆栈参数',
      )
      if (o.mode === 'none') return draw('imageStackConvertSmartObject', 'Stack Mode None')
      const label =
        o.mode === 'standardDeviation' ? 'Standard Deviation' : o.mode[0].toUpperCase() + o.mode.slice(1)
      return draw(
        'applyImageStackPluginRenderer',
        'Stack Mode',
        null,
        field('imageStackPlugin', 'type', { classId: opt(stackClasses, o.mode) }),
        text('Nm  ', label),
      )
    }
    case 'convertSmart':
      only(o, ['op', 'id', 'ids', 'bounds'])
      check(!o.bounds || o.bounds === 'layers', 'ATN 按所选图层范围转换，请用 JSON 保留完整画布')
      return draw('newPlacedLayer', 'Convert to Smart Object')
    case 'smartToLayers':
      only(o, ['op', 'id', 'placement', 'keepOriginal'])
      check(
        o.placement === 'original' && o.keepOriginal === false,
        'ATN 仅支持按原始尺寸居中并移除原对象，请用 JSON 保留当前转换设置',
      )
      return draw('placedLayerConvertToLayers', 'Convert to Layers')
    case 'rasterSmart':
      only(o, ['op', 'id'])
      return draw('rasterizeLayer', 'Rasterize Layer', 'rasterizeLayer', layer())
    case 'mergeLayers':
      only(o, ['op', 'id', 'mode'])
      if (o.mode === 'active') return draw('mergeLayersNew', 'Merge Down')
      if (o.mode === 'flatten') return draw('flattenImage', 'Flatten Image')
      check(o.mode === 'visible' || o.mode === 'stamp', '无法表示多选图层')
      return draw('mergeVisible', 'Merge Visible', 'MrgV', bool('Dplc', o.mode === 'stamp'))
    case 'smartFilter':
    case 'pixelFilter':
      only(o, ['op', 'id', 'kind', 'params', 'liveWhenSmart', 'action'])
      check(!o.action || o.action === 'add', '只能导出新增滤镜')
      return filter(o)
    case 'filter':
      only(o, ['op', 'id', 'filter'])
      check(o.filter === 'invert', '此图像操作需要匹配的滤镜')
      return draw('invert', 'Invert')
    case 'select':
      return select(o)
    case 'maskFromSelection': {
      only(o, ['op', 'id', 'coverage', 'invert', 'deselect'])
      check(o.deselect !== false || o.coverage === 'all', '创建蒙版时需要明确清除选区')
      const type = o.coverage === 'all' ? (o.invert ? 'HdAl' : 'RvlA') : o.invert ? 'HdSl' : 'RvlS'
      return draw(
        'make',
        'Make',
        'Mk  ',
        field('Nw  ', 'type', { classId: 'Chnl' }),
        reference('At  ', 'Chnl', 'Enmr', { category: 'Chnl', key: 'Msk ' }),
        en('Usng', 'UsrM', type),
      )
    }
    case 'fill': {
      only(o, ['op', 'id', 'color', 'opacity', 'blendMode', 'preserveAlpha'])
      check(/^#[0-9a-f]{6}$/i.test(o.color), '请明确设置 6 位 RGB 填充颜色')
      const rgb = object(
        'Clr ',
        'RGBC',
        ...['Rd  ', 'Grn ', 'Bl  '].map((k, i) =>
          field(k, 'doub', parseInt(o.color.slice(i * 2 + 1, i * 2 + 3), 16)),
        ),
      )
      return draw(
        'fill',
        'Fill',
        'Fl  ',
        en('Usng', 'FlCn', 'Clr '),
        rgb,
        measure('Opct', (o.opacity ?? 1) * 100, '#Prc'),
        en('Md  ', 'BlnM', opt(blends, o.blendMode || 'normal')),
        bool('PrsT', o.preserveAlpha),
      )
    }
    case 'revealAll':
      only(o, ['op'])
      return draw('revealAll', 'Reveal All')
    case 'imageSize': {
      only(o, ['op', 'width', 'height', 'unit', 'interpolation', 'resolution', 'scaleStyles', 'resample'])
      check(o.resample !== false && (o.width || o.height), '只支持有尺寸的重采样')
      const u = unitId(o.unit)
      return draw(
        'imageSize',
        'Image Size',
        'ImgS',
        measure('Wdth', o.width, u),
        measure('Hght', o.height, u),
        measure('Rslt', o.resolution, '#Rsl'),
        bool('scaleStyles', o.scaleStyles ?? true),
        bool('CnsP', !(o.width && o.height)),
        resampling(o.interpolation || 'bicubic'),
      )
    }
    case 'canvasSize': {
      only(o, ['op', 'width', 'height', 'unit', 'anchor', 'relative'])
      const u = unitId(o.unit),
        i = anchors.indexOf(o.anchor ?? 'center')
      return draw(
        'canvasSize',
        'Canvas Size',
        'CnvS',
        bool('Rltv', o.relative),
        measure('Wdth', o.width, u),
        measure('Hght', o.height, u),
        en('Hrzn', 'HrzL', ['Left', 'Cntr', 'Rght'][i % 3]),
        en('Vrtc', 'VrtL', ['Top ', 'Cntr', 'Btom'][Math.floor(i / 3)]),
      )
    }
    case 'rotateCanvas': {
      only(o, ['op', 'angle', 'flipX', 'flipY'])
      const doc = ordinal('null', 'Dcmn', 'Frst')
      check([o.angle, o.flipX, o.flipY].filter(Boolean).length === 1, '请将翻转、旋转分步录制')
      return o.angle
        ? draw('rotateEventEnum', 'Rotate', 'Rtte', doc, measure('Angl', o.angle, '#Ang'))
        : draw('flip', 'Flip', 'Flip', doc, en('Axis', 'Ornt', o.flipX ? 'Hrzn' : 'Vrtc'))
    }
    case 'crop': {
      only(o, ['op', 'x', 'y', 'width', 'height', 'angle', 'deletePixels'])
      const x = o.x ?? 0,
        y = o.y ?? 0
      check(!!o.width === !!o.height && ((!x && !y) || o.width), '缺少裁剪边界')
      return draw(
        'crop',
        'Crop',
        'Crop',
        o.width &&
          object(
            'T   ',
            'Rctn',
            measure('Top ', y),
            measure('Left', x),
            measure('Btom', y + o.height),
            measure('Rght', x + o.width),
          ),
        measure('Angl', o.angle, '#Ang'),
        bool('Dlt ', o.deletePixels ?? false),
      )
    }
    case 'checkpoint': {
      only(o, ['op', 'action', 'name', 'replace'])
      if (o.action === 'mark')
        return draw(
          'make',
          'Make',
          'Mk  ',
          reference('null', 'SnpS', 'Clss'),
          reference('From', 'HstS', 'prop', { key: 'CrnH' }),
          text('Nm  ', o.name),
          en('Usng', 'HstS', 'FllD'),
          bool('replaceExisting', o.replace),
        )
      const remove = o.action === 'remove'
      return draw(
        remove ? 'delete' : 'select',
        remove ? 'Delete' : 'Select',
        remove ? 'Dlt ' : 'slct',
        reference('null', 'SnpS', 'name', { value: o.name }),
      )
    }
    default:
      throw Error('暂不能导出 ' + o.op + '，请保存动作 JSON')
  }
}

function same(a, b) {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  )
}
function readSource(recipe) {
  if (!recipe.atn) return null
  const set = readAtn(atnBytes(recipe.atn))
  check(set.actions.length === 1, '请为每个动作保留独立的原件')
  return { set, a: set.actions[0], recipe: translateAtn(set, 0) }
}
function keepFlag(original, next, initial) {
  return original != null && !!original === !!next ? original : Number(next ?? initial)
}
function exportRow(record, notes) {
  const { recipe: r, source: src } = record
  const a = src?.a,
    before = src?.recipe
  const row = { ...a, name: before?.name === r.name ? a.name : r.name }
  if (!a || r.color !== before.color) {
    row.color = Math.max(0, atnColors.indexOf(r.color))
    if (r.color && !row.color) notes.add('自定义按钮色在 ATN 中改为无色')
  }
  if (r.shortcut) {
    check(!r.shortcut.includes('Alt'), 'Option / Alt 动作键请保存为 JSON')
    row.key = Number(r.shortcut.split('F').at(-1))
    row.shift = Number(r.shortcut.includes('Shift'))
    row.command = 0
  }
  let active = '@active'
  row.steps = r.steps.map((step, index) => {
    const old = before?.steps[step.atnId]
    let output
    try {
      if (
        old &&
        same(old.operation, step.operation) &&
        same(old.unavailable, step.unavailable) &&
        old.note === step.note &&
        old.pause === step.pause
      ) {
        if (old.operation) mapTargetNames(old.operation, before.targets, r.targets)
        output = a.steps[step.atnId]
        if (old.unavailable) notes.add('含原始未转译步骤，载入 Photoshop 前请核对脚本与文件操作')
      } else {
        check(!a || src.set.version === 16, '请导出 JSON 保留旧版动作的修改')
        if (step.pause) {
          output = draw('stop', 'Stop', 'Stop', text('Msge', step.note), bool('Cntn', true))
          output.dialog = 1
        } else {
          check(!step.note, '请将提示单独设为暂停步骤')
          check(step.operation, '未转译步骤缺少原始记录')
          output = createStep(step.operation, active)
        }
      }
      const enabled = keepFlag(output.enabled, !step.disabled, 1)
      const dialog = keepFlag(output.dialog, step.pause ? true : !!step.dialog, 0)
      const op = step.operation
      if (
        enabled &&
        op &&
        ([
          'targetLayer',
          'layer',
          'duplicate',
          'emptyGroup',
          'group',
          'mergeLayers',
          'delete',
          'convertSmart',
          'smartToLayers',
          'layerViaSelection',
          'paste',
          'adjustment',
          'ungroup',
          'shape',
        ].includes(op.op) ||
          (op.op === 'checkpoint' && op.action === 'restore'))
      )
        active = '$' + (index + 1)
      return { ...output, enabled, dialog }
    } catch (e) {
      throw Error(r.name + ' · 第 ' + (index + 1) + ' 步 · ' + e.message)
    }
  })
  return row
}
function mapTargetNames(operation, original = {}, updated = {}) {
  for (const key of Object.keys(original)) {
    if (!same(original[key], updated[key])) {
      check(
        !Object.values(operation)
          .flat()
          .includes('@' + key),
        '原始图层绑定已经改变，请导出 JSON',
      )
    }
  }
}
export function exportAtn(input) {
  const recipes = Array.isArray(input) ? input : [input]
  check(recipes.length && recipes.length <= 256, '请选择一个动作组')
  const notes = new Set()
  const rows = recipes.map((v) => {
    const { action: recipe, params } = analyzeAction(v)
    check(!Object.keys(params).length, 'ATN 没有变量绑定，请保存动作 JSON 或先将变量固定为值')
    return { recipe, source: readSource(recipe) }
  })
  const { source, recipe } = rows[0]
  const set = source?.set
  const name = recipe.set || 'PhotoSuper'
  const trailing = rows.map((r) => r.source?.set.trailing).filter((b) => b?.length)
  check(trailing.length <= 1, '多个 ATN 尾记录无法合并，请单独保存')
  for (const row of rows) {
    check((row.recipe.set || 'PhotoSuper') === name, '请一次导出一个动作组')
    check((row.source?.set.version ?? 16) === (set?.version ?? 16), '不同版本的动作需要分开导出')
  }
  const actions = rows.map((r) => exportRow(r, notes))
  const bytes = writeAtn({
    ...set,
    name: source?.recipe.set === name ? set.name : name,
    actions,
    trailing: trailing[0],
  })
  const test = readAtn(bytes)
  for (const [i, { recipe: r, source: src }] of rows.entries()) {
    const decoded = translateAtn(test, i)
    check(decoded.steps.length === r.steps.length, 'ATN 写出后的步骤数量有变化')
    for (const [j, s] of decoded.steps.entries()) {
      const original = r.steps[j]
      if (original.unavailable) check(s.unavailable, 'ATN 原始步骤已改变')
      else check(!s.unavailable, r.name + ' · 第 ' + (j + 1) + ' 步回读失败 · ' + s.unavailable)
      // A disabled or moved step can change the implicit current layer in the
      // native player even when all source descriptors have been preserved.
      if (src && s.operation && same(original.operation, src.recipe.steps[original.atnId]?.operation)) {
        for (const key of ['id', 'ids', 'above']) {
          const old = original.operation[key],
            now = s.operation[key]
          if (!same(old, now))
            throw Error(r.name + ' · 第 ' + (j + 1) + ' 步目标发生变化，请检查禁用或移动的步骤')
        }
      }
    }
  }
  return { bytes, notes: [...notes], name }
}
