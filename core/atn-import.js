import { stackClasses } from './atn-dictionary.js'
import { check } from './surface.js'
import { readAtn, writeAtn, atnText } from './atn-file.js'
import { analyzeAction } from './action-sequence.js'
import { mapReferences } from './references.js'
import { operationSchema } from '../cli/operation-guide.js'
import { anchors } from './geometry-plan.js'
import {
  eventIds,
  atnFilters,
  blends,
  layerLock,
  selectKinds,
  labels,
  units,
  interpolation,
  modifySelection,
  atnColors,
  ordinals,
} from './atn-dictionary.js'

const own = (obj, k) => Object.hasOwn(obj, k)
function lookup(map, key) {
  check(own(map, key), '不识别的参数 ' + String(key).slice(0, 48))
  return map[key]
}
function props(d, allowed = []) {
  const p = Object.create(null)
  for (const { type, key, value } of d?.items || []) {
    check(allowed.includes(key) && !own(p, key), '无法转译属性 ' + key)
    p[key] = type === 'VlLs' ? value.map((v) => v.value) : value
  }
  return p
}
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined))
const unit = (v, kind) => {
  check((!v?.unit || kind === v.unit) && Number.isFinite(v?.value ?? v), '单位或数值异常')
  return v.value ?? v
}
function one(ref, kind) {
  check(
    Array.isArray(ref) && ref.length === 1 && (!kind || ref[0]?.classId === kind),
    '需要单一目标 ' + (kind || ''),
  )
  return ref[0]
}
function current(ref, kind = 'Lyr ') {
  const t = one(ref, kind)
  check(
    t.kind === 'Enmr' && t.category === 'Ordn' && (t.key === 'Trgt' || (kind === 'Dcmn' && t.key === 'Frst')),
    '请使用当前目标',
  )
}
function target(ref, state) {
  const t = one(ref, 'Lyr ')
  if (t.kind === 'name') {
    const key = 'target' + (Object.keys(state.targets).length + 1)
    for (const [k, v] of Object.entries(state.targets)) if (v.path[0] === t.value) return '@' + k
    check(t.value.length && t.value.length <= 255 && t.value === t.value.trim(), '无法按名称匹配')
    state.targets[key] = { path: [t.value] }
    return '@' + key
  }
  current(ref)
  return state.id
}
function offset(d) {
  const { Hrzn: x, Vrtc: y } = props(d, ['Hrzn', 'Vrtc'])
  check(x?.unit === y?.unit, '混用偏移单位')
  return { offset: [unit(x, x?.unit), unit(y, y?.unit)], offsetUnit: lookup(units, x?.unit) }
}
function sample(v, step) {
  if (v == null) return
  if (['automaticInterpolation', 'bicubicAutomatic'].includes(v.key))
    step.caution = '自动插值在本机采用双三次插值，请对照检查'
  return lookup(interpolation, v.key)
}
function dimensions(d, canvas, step) {
  const p = props(
    d,
    canvas
      ? ['Wdth', 'Hght', 'Rltv', 'Hrzn', 'Vrtc', 'canvasExtensionColorType']
      : ['Wdth', 'Hght', 'Rslt', 'CnsP', 'scaleStyles', 'Intr', 'resample'],
  )
  const { Wdth: w, Hght: h } = p
  const u = w?.unit || h?.unit
  check(!w || !h || w.unit === h.unit, '混用图像尺寸单位')
  const size = { width: w && unit(w, u), height: h && unit(h, u), unit: u && lookup(units, u) }
  if (canvas) {
    const x = lookup({ Left: 0, Cntr: 1, Rght: 2 }, p.Hrzn?.key ?? 'Cntr')
    const y = lookup({ 'Top ': 0, Cntr: 1, Btom: 2 }, p.Vrtc?.key ?? 'Cntr')
    if (p.Rltv) {
      size.width ??= 0
      size.height ??= 0
    }
    if (u === '#Prc') {
      size.width ??= 100
      size.height ??= 100
    }
    const extra = p.canvasExtensionColorType?.key
    let background
    if (extra) {
      if (extra === 'BckC' && u === '#Prc' && size.width <= 100 && size.height <= 100 && !p.Rltv)
        background = undefined
      else background = lookup({ Blck: '#000000', 'Wht ': '#ffffff', 'Gry ': '#808080' }, extra)
    }
    return { op: 'canvasSize', ...size, background, relative: p.Rltv, anchor: anchors[y * 3 + x] }
  }
  check(w || h || p.Rslt, '需要图像尺寸或分辨率')
  check(!(p.CnsP === false && !!w !== !!h), '缺少另一个方向的尺寸')
  return {
    op: 'imageSize',
    ...size,
    scaleStyles: p.scaleStyles,
    resolution: p.Rslt && unit(p.Rslt, '#Rsl'),
    resample: p.resample,
    interpolation: sample(p.Intr, step),
  }
}
function properties(d, id) {
  const p = props(d, ['Nm  ', 'Md  ', 'Opct', 'Fill', 'Grup', 'Vsbl', 'layerLocking', 'Clr '])
  if (p.layerLocking || p['Clr ']) {
    check(
      Object.keys(p).every((key) => ['layerLocking', 'Clr '].includes(key)),
      '图层标签和属性需要分开修改',
    )
    const a = { op: 'layerOptions', id }
    if (p['Clr ']) a.label = lookup(labels, p['Clr '].key)
    if (p.layerLocking) {
      const q = props(p.layerLocking, [...Object.keys(layerLock), 'protectNone'])
      check(
        Object.keys(q).length &&
          (!own(q, 'protectNone') || (q.protectNone === true && Object.keys(q).length === 1)),
        '无法判断锁定范围',
      )
      a.protect = Object.fromEntries(
        Object.entries(layerLock)
          .filter(([k]) => q.protectNone || own(q, k))
          .map(([k, v]) => [v, q[k] ?? false]),
      )
    }
    return a
  }
  const opacity = (v) => (v == null ? undefined : unit(v, '#Prc') / 100)
  const obj = clean({
    op: 'set',
    id,
    name: p['Nm  '],
    visible: p.Vsbl,
    opacity: opacity(p.Opct),
    fillOpacity: opacity(p.Fill),
    blendMode: p['Md  '] && lookup(blends, p['Md  '].key),
    clipping: p.Grup,
  })
  check(Object.keys(obj).length > 2, '缺少图层属性')
  return obj
}
const selectionTarget = (t) => t?.kind === 'prop' && t.classId === 'Chnl' && t.key === 'fsel'
function setSelection(p, state) {
  const t = p['T   ']
  if (t?.category === 'Ordn') return { op: 'select', kind: lookup(selectKinds, t.key) }
  if (Array.isArray(t)) {
    check(t.length === 1 || t.length === 2, '需要单个选区来源')
    const id = t.length === 1 ? state.id : target(t.slice(1), state)
    const ref = t[0]
    check(ref.kind === 'Enmr' && ['Path', 'Chnl'].includes(ref.classId), '无法匹配选区来源')
    return {
      op: 'select',
      kind: lookup(
        { Trsp: 'transparency', Msk: 'mask', 'Msk ': 'mask', vectorMask: 'vector', filterMask: 'filterMask' },
        ref.key,
      ),
      id,
    }
  }
  if (['Rctn', 'Elps'].includes(t?.classId)) {
    const r = props(t, ['Left', 'Top ', 'Rght', 'Btom'])
    const u = r.Left?.unit ?? '#Pxl'
    const x = unit(r.Left, u),
      y = unit(r['Top '], u)
    return {
      op: 'select',
      kind: t.classId === 'Rctn' ? 'rectangle' : 'ellipse',
      unit: lookup(units, u),
      x,
      y,
      width: unit(r.Rght, u) - x,
      height: unit(r.Btom, u) - y,
      antialias: p.AntA,
      feather: p.Fthr && unit(p.Fthr, '#Pxl'),
    }
  }
  if (t?.classId === 'Pnt ') {
    const r = props(t, ['Hrzn', 'Vrtc'])
    const point = (v) => (v?.unit === '#Prc' && v.value === 0 ? 0 : unit(v, '#Pxl'))
    return {
      op: 'select',
      kind: 'wand',
      id: state.id,
      merged: p.Mrgd ?? false,
      x: point(r.Hrzn),
      y: point(r.Vrtc),
      tolerance: p.Tlrn,
      contiguous: p.Cntg,
      antialias: p.AntA,
    }
  }
  throw Error('不识别的选区类型')
}
function rgb(d) {
  check(d?.classId === 'RGBC', '需要 RGB 颜色')
  const p = props(d, ['Rd  ', 'Grn ', 'Bl  '])
  return (
    '#' +
    ['Rd  ', 'Grn ', 'Bl  ']
      .map((k) => {
        check(Number.isFinite(p[k]), '颜色通道无效')
        return Math.min(255, Math.max(0, Math.round(p[k])))
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  )
}
function make(d, state) {
  const p = props(d, [
    'null',
    'From',
    'Usng',
    'LyrI',
    'Nm  ',
    'layerSectionStart',
    'layerSectionEnd',
    'replaceExisting',
    'Nw  ',
    'At  ',
    'Cpy ',
    'DocI',
  ])
  if (p['Nw  ']) {
    const item = p['Nw  ']
    if (item.classId === 'Chnl' && one(p['At  '], 'Chnl').key === 'Msk ') {
      const kind = p.Usng?.key
      check(['RvlS', 'HdSl', 'RvlA', 'HdAl'].includes(kind), '不支持此蒙版初始化')
      const all = ['RvlA', 'HdAl'].includes(kind)
      return {
        op: 'maskFromSelection',
        id: state.id,
        invert: ['HdSl', 'HdAl'].includes(kind),
        deselect: !all,
        coverage: all ? 'all' : 'selection',
      }
    }
    if (item.classId === 'Lyr ' && p.Usng?.key === 'Slct' && p['Cpy '] === true) {
      const q = props(item, ['Nm  ', 'Clr '])
      return {
        op: 'layerViaSelection',
        id: state.id,
        name: q['Nm  '],
        label: q['Clr '] && lookup(labels, q['Clr '].key),
        duplicateIfNone: true,
        deselect: true,
      }
    }
    throw Error('暂不能创建此目标 ' + item.classId)
  }
  const t = one(p.null)
  check(t.kind === 'Clss', '创建目标异常')
  const name = p['Nm  ']
  if (t.classId === 'SnpS') {
    const from = one(p.From, 'HstS')
    check(from.key === 'CrnH' && (!p.Usng || p.Usng.key === 'FllD'), '只支持当前文档的完整快照')
    return { op: 'checkpoint', action: 'mark', name, replace: p.replaceExisting }
  }
  if (t.classId === 'Lyr ') {
    check(!p.From, '不支持此图层来源')
    const q = props(p.Usng, ['Nm  ', 'Clr '])
    return {
      op: 'layer',
      above: state.id,
      name: q['Nm  '] ?? name,
      label: q['Clr '] && lookup(labels, q['Clr '].key),
    }
  }
  if (t.classId === 'layerSection') {
    const q = props(p.Usng, ['Nm  ', 'Clr '])
    const style = { name: q['Nm  '] ?? name, label: q['Clr '] && lookup(labels, q['Clr '].key) }
    if (p.From) return { op: 'group', ids: [target(p.From, state)], ...style }
    return { op: 'emptyGroup', above: state.id, ...style }
  }
  if (t.classId === 'slice') {
    const q = props(p.Usng, ['Type', 'Lyr '])
    check(q.Type?.key === 'Lyr ', '仅支持从图层创建切片')
    return { op: 'slice', action: 'fromLayer', id: target(q['Lyr '], state), name }
  }
  if (t.classId === 'contentLayer') {
    const q = props(p.Usng, ['Type', 'Nm  ', 'Shp ', 'strokeStyle'])
    check(q.Type?.classId === 'solidColorLayer', '需要纯色填充')
    const color = rgb(props(q.Type, ['Clr '])['Clr '])
    const shape = { op: 'shape', above: state.id, color, name: q['Nm  '] ?? name }
    if (!q['Shp ']) return { ...shape, kind: 'fill', maskSelection: true }
    const r = q['Shp ']
    if (q.strokeStyle) {
      const fields = q.strokeStyle.items
      check(
        fields.some((v) => v.key === 'strokeEnabled' && !v.value) &&
          !fields.some((v) => v.key === 'fillEnabled' && !v.value),
        '描边设置需要单独转译',
      )
    }
    check(['Rctn', 'Elps'].includes(r.classId), '暂不支持此形状')
    const info = props(r, [
      'Left',
      'Top ',
      'Rght',
      'Btom',
      'unitValueQuadVersion',
      'topLeft',
      'topRight',
      'bottomLeft',
      'bottomRight',
    ])
    check(
      ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].every((k) => !(info[k]?.value > 0)),
      '暂不支持此形状圆角',
    )
    const bounds = setSelection(
      { 'T   ': { ...r, items: r.items.filter((v) => ['Left', 'Top ', 'Rght', 'Btom'].includes(v.key)) } },
      state,
    )
    return { ...bounds, ...shape }
  }
  if (t.classId === 'AdjL') {
    const q = props(p.Usng, ['Type', 'Nm  '])
    const r = props(q.Type, ['presetKind'])
    check(!r.presetKind || r.presetKind.key === 'presetKindDefault', '自定义调整需要单独编辑')
    const kind = lookup({ Lvls: 'levels', Crvs: 'curves', Invr: 'invert' }, q.Type.classId)
    return { op: 'adjustment', kind, above: state.id, name: q['Nm  '] ?? name }
  }
  throw Error('创建 ' + t.classId)
}
function filter(event, d, state, step) {
  const [, kind, spec = {}] = atnFilters[event]
  const p = props(
    d,
    Object.values(spec).map(([key]) => key),
  )
  const params = {}
  for (const [name, [key, u]] of Object.entries(spec)) {
    const val = unit(p[key], u)
    check(u !== 'long' || Number.isInteger(val), '滤镜参数应为整数')
    params[name] = val
  }
  step.caution = '滤镜采用本机算法，智能对象会添加可编辑的智能滤镜'
  return { op: 'pixelFilter', id: state.id, kind, params, liveWhenSmart: true }
}
function transform(event, d, state, step) {
  const p = props(
    d,
    event === 'move'
      ? ['null', 'T   ', 'Adjs', 'LyrI', 'Vrsn']
      : ['null', 'FTcs', 'Ofst', 'Wdth', 'Hght', 'Angl', 'Intr', 'replaceLayer', 'Lnkd'],
  )
  const selection = p.null && selectionTarget(one(p.null))
  const id = selection ? null : p.null ? target(p.null, state) : state.id
  const to = event === 'move' ? p['T   '] : p.Ofst
  if (Array.isArray(to)) {
    const ref = one(to, 'Lyr ')
    check(event === 'move' && !p.Adjs && !selection, '无法确定图层顺序')
    if (ref.kind === 'indx' && ref.value === 0) return { op: 'reorder', ids: [id], where: 'back' }
    check(ref.kind === 'Enmr', '无法解析移动位置')
    return {
      op: 'reorder',
      ids: [id],
      where: lookup({ Frnt: 'front', Back: 'back', Frwr: 'up', Bckw: 'down' }, ref.key),
    }
  }
  check(!p.Adjs && (!to || to.classId === 'Ofst'), '不能转译偏移')
  const off = to ? offset(to) : {}
  const interpolation = sample(p.Intr, step)
  const rotation = p.Angl != null ? unit(p.Angl, '#Ang') : undefined
  const scale = p.Wdth || p.Hght ? [unit(p.Wdth, '#Prc'), unit(p.Hght, '#Prc')] : undefined
  const origin = p.FTcs?.key
  if ((scale || rotation) && origin && origin !== 'Qcsa' && origin !== 'Qcsi')
    throw Error('此变换中心暂不支持')
  if (p.replaceLayer) {
    const r = props(p.replaceLayer, ['From', 'T   '])
    const a = one(r.From, 'Lyr '),
      b = one(r['T   '], 'Lyr ')
    check(a.kind === 'Idnt' && b.kind === 'Idnt' && a.value === b.value, '不能替换其他图层')
    step.caution = '变换应用于当前图层，请检查中心位置'
  }
  check(to || rotation != null || scale, '变换缺少参数')
  if (selection) {
    check(!scale && off.offsetUnit === 'pixels', '此选区变换暂不支持')
    return { op: 'select', kind: 'transform', matrix: [1, 0, 0, 1, ...off.offset], interpolation, rotation }
  }
  const scalePercent = scale?.map(Math.abs)
  return {
    op: 'transform',
    id,
    ...off,
    scalePercent,
    flipX: scale?.[0] < 0 || undefined,
    flipY: scale?.[1] < 0 || undefined,
    interpolation,
    rotation,
  }
}

function translate(s, state, step) {
  const { event: raw, descriptor: d } = s
  const event = own(eventIds, raw) ? eventIds[raw] : raw
  const id = state.id
  if (own(atnFilters, event)) return filter(event, d, state, step)
  if (own(modifySelection, event)) {
    const p = props(d, ['By  ', 'Rds ', 'selectionModifyEffectAtCanvasBounds'])
    return {
      op: 'select',
      kind: modifySelection[event],
      radius: unit(p['By  '] ?? p['Rds '], '#Pxl'),
      edges: p.selectionModifyEffectAtCanvasBounds,
    }
  }
  switch (event) {
    case 'duplicate': {
      const p = props(d, ['null', 'Vrsn', 'Nm  ', 'Idnt', 'LyrI'])
      check(!p.Idnt || p.Idnt.length === 1, '多图层复制')
      return { op: 'duplicate', id: p.null ? target(p.null, state) : id, name: p['Nm  '] }
    }
    case 'select': {
      const p = props(d, ['null', 'MkVs', 'LyrI'])
      const t = one(p.null)
      if (t.kind === 'name' && t.classId === 'SnpS')
        return { op: 'checkpoint', action: 'restore', name: t.value }
      check(t.classId === 'Lyr ', '选择对象 ' + t.classId)
      if (t.kind === 'name') return { op: 'targetLayer', name: t.value, reveal: p.MkVs }
      check(t.kind === 'Enmr' && t.category === 'Ordn', '无法匹配选中的图层')
      const where = lookup(ordinals, t.key)
      return {
        op: 'targetLayer',
        where,
        id: ['above', 'below'].includes(where) ? id : undefined,
        reveal: p.MkVs,
      }
    }
    case 'set': {
      const p = props(d, [
        'null',
        'T   ',
        'Tlrn',
        'Mrgd',
        'AntA',
        'Cntg',
        'Fthr',
        'LyrI',
        'Vrsn',
        'vectorMaskParams',
      ])
      const t = one(p.null)
      if (selectionTarget(t)) return setSelection(p, state)
      check(p['T   ']?.classId === 'Lyr ', '不支持该属性目标')
      return properties(p['T   '], target(p.null, state))
    }
    case 'show':
    case 'hide': {
      const p = props(d, ['null'])
      const ref = Array.isArray(p.null?.[0]) ? one(p.null) : p.null
      return { op: 'set', id: target(ref, state), visible: event === 'show' }
    }
    case 'make':
      return make(d, state)
    case 'delete': {
      const p = props(d, ['null', 'LyrI'])
      const t = one(p.null)
      if (t.kind === 'name' && t.classId === 'SnpS')
        return { op: 'checkpoint', action: 'remove', name: t.value }
      check(!p.LyrI || p.LyrI.length === 1, '批量删除')
      return { op: 'delete', id: target(p.null, state) }
    }
    case 'groupEvent':
    case 'ungroup': {
      const p = props(d, ['null'])
      return { op: 'set', id: p.null ? target(p.null, state) : id, clipping: event === 'groupEvent' }
    }
    case 'ungroupLayersEvent': {
      const p = props(d, ['null', 'LyrI'])
      return { op: 'ungroup', ids: [p.null ? target(p.null, state) : id] }
    }
    case 'flattenImage':
      props(d)
      return { op: 'mergeLayers', mode: 'flatten' }
    case 'mergeVisible':
      return { op: 'mergeLayers', mode: props(d, ['Dplc']).Dplc ? 'stamp' : 'visible' }
    case 'mergeLayersNew':
      props(d)
      return { op: 'mergeLayers', mode: 'active', id }
    case 'imageStackConvertSmartObject':
      props(d)
      return { op: 'stackMode', id, mode: 'none', scope: 'instance' }
    case 'applyImageStackPluginRenderer': {
      const p = props(d, ['imageStackPlugin', 'Nm  '])
      check(
        d.items.some((t) => t.key === 'imageStackPlugin' && t.type === 'type') &&
          (p['Nm  '] == null || typeof p['Nm  '] === 'string'),
        '堆栈模式描述符异常',
      )
      return {
        op: 'stackMode',
        id,
        mode: lookup(stackClasses, p.imageStackPlugin?.classId),
        scope: 'instance',
        storage: 'photoshop',
      }
    }
    case 'newPlacedLayer':
      props(d)
      return { op: 'convertSmart', id, bounds: 'layers' }
    case 'placedLayerConvertToLayers':
      props(d)
      step.caution = '展开为原始尺寸，移除当前实例和外层智能滤镜'
      return { op: 'smartToLayers', id, placement: 'original', keepOriginal: false }
    case 'rasterizeLayer': {
      const p = props(d, ['null'])
      step.caution = '此步骤要求目标是智能对象'
      return { op: 'rasterSmart', id: p.null ? target(p.null, state) : id }
    }
    case 'fill': {
      const p = props(d, [
        'Usng',
        'Opct',
        'Md  ',
        'Clr ',
        'PrsT',
        'contentAwareColorAdaptationFill',
        'contentAwareRotateFill',
        'contentAwareScaleFill',
        'contentAwareMirrorFill',
      ])
      const src = p.Usng?.key
      const opacity = p.Opct ? unit(p.Opct, '#Prc') / 100 : 1
      const blendMode = p['Md  '] ? lookup(blends, p['Md  '].key) : 'normal'
      if (src === 'contentAware') {
        check(
          !p.contentAwareRotateFill &&
            !p.contentAwareScaleFill &&
            !p.contentAwareMirrorFill &&
            opacity === 1 &&
            blendMode === 'normal',
          '需要单独设置内容识别选项',
        )
        step.caution = '本机内容识别算法与 Photoshop 的取样和细节有差异'
        return { op: 'repair', action: 'fill', output: 'current', id }
      }
      const color =
        src === 'Clr '
          ? rgb(p['Clr '])
          : lookup({ Blck: '#000000', 'Wht ': '#ffffff', 'Gry ': '#808080' }, src)
      return { op: 'fill', id, color, opacity, blendMode, preserveAlpha: p.PrsT }
    }
    case 'polar': {
      const p = props(d, ['Cnvr'])
      const conversion = lookup({ PlrR: 'polar to rectangular', RctP: 'rectangular to polar' }, p.Cnvr?.key)
      return { op: 'pixelFilter', id, kind: 'polar coordinates', params: { conversion }, liveWhenSmart: true }
    }
    case 'offset': {
      const p = props(d, ['Hrzn', 'Vrtc', 'Fl  '])
      const undefinedAreas = lookup(
        { 'Wrp ': 'wrap around', RptE: 'repeat edge pixels', Trns: 'set to transparent' },
        p['Fl  ']?.key,
      )
      return {
        op: 'pixelFilter',
        id,
        kind: 'offset',
        params: { horizontal: p.Hrzn, vertical: p.Vrtc, undefinedAreas },
        liveWhenSmart: true,
      }
    }
    case 'copyToLayer':
    case 'cutToLayer':
      props(d)
      return {
        op: 'layerViaSelection',
        id,
        cut: event === 'cutToLayer',
        duplicateIfNone: event === 'copyToLayer',
        deselect: true,
      }
    case 'clearEvent':
      props(d)
      return { op: 'clear', id }
    case 'copyEvent':
      props(d)
      return { op: 'copy', id, asPixels: true }
    case 'copyMerged':
      props(d)
      return { op: 'copy', merged: true, asPixels: true }
    case 'paste': {
      const p = props(d, ['AntA', 'As  ', 'inPlace'])
      check(!p['As  '] || p['As  '].classId === 'Pxel', '不能以此格式粘贴')
      check(!p.AntA || p.AntA.key === 'Anno', '不支持该抗锯齿选项')
      return { op: 'paste', above: id, asPixels: true, mode: p.inPlace ? 'inPlace' : 'center' }
    }
    case 'inverse':
      props(d)
      return { op: 'select', kind: 'invert' }
    case 'selectSubject':
    case 'autoCutout': {
      const p = props(d, ['sampleAllLayers'])
      step.caution = '主体识别使用本机模型'
      return { op: 'select', kind: 'subject', id, merged: p.sampleAllLayers }
    }
    case 'selectSky':
      props(d)
      return { op: 'select', kind: 'sky', id }
    case 'move':
    case 'transform':
      return transform(event, d, state, step)
    case 'imageSize':
    case 'canvasSize':
      return dimensions(d, event === 'canvasSize', step)
    case 'trim': {
      const p = props(d, ['trimBasedOn', 'Top ', 'Left', 'Rght', 'Btom'])
      const basedOn = lookup(
        { Trns: 'transparent', topLeftPixelColor: 'topLeft', bottomRightPixelColor: 'bottomRight' },
        p.trimBasedOn?.key,
      )
      return {
        op: 'trim',
        basedOn,
        top: p['Top '],
        bottom: p.Btom,
        left: p.Left,
        right: p.Rght,
        deletePixels: true,
      }
    }
    case 'crop': {
      const p = props(d, ['Dlt ', 'Angl', 'T   ', 'CnsP'])
      const r = p['T   '] ? setSelection(p, state) : null
      check(!r || (r.kind === 'rectangle' && r.unit === 'pixels'), '需要矩形边界')
      return {
        op: 'crop',
        x: r?.x,
        y: r?.y,
        width: r?.width,
        height: r?.height,
        deletePixels: p['Dlt '],
        angle: p.Angl && unit(p.Angl, '#Ang'),
      }
    }
    case 'revealAll':
      props(d)
      return { op: 'revealAll' }
    case 'flip':
    case 'rotateEventEnum': {
      const p = props(d, ['null', event === 'flip' ? 'Axis' : 'Angl'])
      const ref = p.null && one(p.null)
      const page = ref?.classId === 'Dcmn'
      if (page) current(p.null, 'Dcmn')
      const o = page ? { op: 'rotateCanvas' } : { op: 'transform', id: p.null ? target(p.null, state) : id }
      if (event === 'flip') o[lookup({ Hrzn: 'flipX', Vrtc: 'flipY' }, p.Axis?.key)] = true
      else o[page ? 'angle' : 'rotation'] = unit(p.Angl, '#Ang')
      return o
    }
    case 'applyComp': {
      const p = props(d, ['null'])
      const ref = one(p.null, 'compsClass')
      check(ref.kind === 'name', '图层复合需要名称')
      return { op: 'comp', action: 'apply', name: ref.value }
    }
    case 'stop': {
      const p = props(d, ['Msge', 'Cntn'])
      check(p.Cntn === true && s.dialog, '该停止点要求中断播放')
      check(!p.Msge || p.Msge.length <= 1000, '停止点信息过长')
      step.pause = true
      step.note = p.Msge?.trim() || '确认后继续'
      step.caution = '将在执行整个动作前一次确认'
      return null
    }
    case 'AdobeScriptAutomation Scripts':
    case 'dJsc':
    case 'save':
    case 'close':
    case 'open':
    case 'export':
    case 'play':
    case 'placedLayerEditContents':
      throw Error('不会自动执行脚本、外部动作或文件命令')
    default:
      throw Error('保留未转译事件')
  }
}

const changesTarget = new Set([
  'targetLayer',
  'layer',
  'duplicate',
  'layerViaSelection',
  'paste',
  'group',
  'emptyGroup',
  'adjustment',
  'convertSmart',
  'smartToLayers',
  'mergeLayers',
  'delete',
  'ungroup',
  'shape',
])
function readable(s, fallback) {
  return (s?.replaceAll('\0', '').trim() || fallback).slice(0, 255)
}
function menuLabel(s) {
  // Dictionary names may use a platform code page. Preserve the original
  // bytes for export. Prefer the stable event ID to mojibake in the UI.
  const fallback = readable(s.event, 'ATN')
  if (/^[\x20-\x7e]*$/.test(s.label)) return readable(s.label, fallback)
  const raw = Uint8Array.from(s.label, (ch) => ch.charCodeAt(0))
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      const value = new TextDecoder(encoding, { fatal: true }).decode(raw)
      if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) continue
      if (encoding === 'utf-8' || /[\u3040-\u30ff\u3400-\u9fff]/.test(value)) return readable(value, fallback)
    } catch {}
  }
  return fallback
}
export function translateAtn(set, index) {
  const a = set.actions[index]
  check(a, '该 ATN 中没有此动作')
  const state = { id: '@active', targets: {} }
  const steps = a.steps.map((s, i) => {
    const step = { label: menuLabel(s), event: readable(s.event, 'ATN'), atnId: i }
    if (!s.enabled) step.disabled = true
    if (s.dialog) step.dialog = true
    try {
      const op = translate(s, state, step)
      if (op) {
        const operation = clean(op)
        const test = mapReferences(operation, (ref) =>
          typeof ref === 'string' && ref.startsWith('@') ? 1 : ref,
        )
        const ok = operationSchema(operation.op).safeParse(test)
        check(ok.success, ok.success ? '' : '参数不适用 ' + ok.error.issues[0].path.join('.'))
        step.operation = operation
        if (s.enabled && (changesTarget.has(op.op) || (op.op === 'checkpoint' && op.action === 'restore')))
          state.id = '$' + (i + 1)
      }
    } catch (e) {
      step.unavailable = readable(step.event + ' · ' + e.message, '无法回放')
    }
    return step
  })
  return {
    version: 1,
    name: readable(a.name, '动作 ' + (index + 1)),
    set: readable(set.name, 'ATN 动作组'),
    ...(atnColors[a.color] ? { color: atnColors[a.color] } : {}),
    ...(Object.keys(state.targets).length ? { targets: state.targets } : {}),
    steps,
  }
}
export function actionFromAtn(set, index) {
  const recipe = translateAtn(set, index)
  check(recipe.steps.length <= 256, '可回放动作最多 256 步 · ' + recipe.name)
  const record = writeAtn({
    ...set,
    actions: [set.actions[index]],
    trailing: index === set.actions.length - 1 ? set.trailing : null,
  })
  return analyzeAction({ ...recipe, atn: atnText(record) }).action
}
export function atnSummary(set) {
  return {
    name: set.name,
    version: set.version,
    trailing: set.trailing.length,
    actions: set.actions.map((a, index) => {
      const { steps } = translateAtn(set, index)
      const unsupported = steps.filter((s) => s.unavailable)
      const blocked = unsupported.filter((s) => !s.disabled)
      return {
        index,
        name: a.name,
        steps: steps.length,
        enabled: steps.filter((s) => !s.disabled).length,
        translated: steps.length - unsupported.length,
        prompts: steps.filter((s) => !s.disabled && (s.dialog || s.note)).length,
        unavailable: unsupported.length,
        blocked: blocked.length,
        firstBlock: blocked[0]?.unavailable,
      }
    }),
  }
}
export function actionsFromAtn(bytes) {
  const set = readAtn(bytes)
  check(set.actions.length && set.actions.length <= 256, '动作库需要 1 至 256 个动作')
  return set.actions.map((_, i) => actionFromAtn(set, i))
}
