import { check, number } from './surface.js'
import { scanPSD } from './preserve.js'
import { resources, replaceResources, view } from './resources.js'

export const labelNames = {
  none: '无',
  red: '红色',
  orange: '橙色',
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  violet: '紫色',
  gray: '灰色',
  seafoam: '海绿色',
  indigo: '靛蓝色',
  magenta: '洋红色',
  fuchsia: '紫红色',
}
export const lockNames = {
  transparency: '透明像素',
  composite: '图像像素',
  position: '位置',
  artboards: '防止自动嵌套',
  all: '全部',
}
export const linkActions = ['link', 'unlink', 'disable', 'enable']
export const advancedKeys = {
  transparencyShapesLayer: 'tsly',
  blendClippendElements: 'clbl',
  blendInteriorElements: 'infx',
  layerMaskAsGlobalMask: 'lmgm',
  vectorMaskAsGlobalMask: 'vmgm',
}
export const knockoutNames = ['none', 'shallow', 'deep']
export const neutral = [0, 0, 255, 255]
export const rangeKeys = ['gray', 'red', 'green', 'blue']
export const alphaLocked = (l) => !!(l.transparencyProtected || l.protected?.transparency)
export const layerLocks = (l) => ({ ...l.protected, transparency: alphaLocked(l) })
export const enabledLink = (l) => (l.linkGroupEnabled !== false && l.linkGroup) || 0
const checkedBoolean = (v) => {
  check(typeof v === 'boolean', '开关参数需要布尔值')
  return v
}
function items(list) {
  return list.flatMap((l) => (l.children ? [l, ...items(l.children)] : [l]))
}
export function expandedLinks(d, ls) {
  const enabled = new Set(ls.map(enabledLink).filter(Boolean))
  if (!enabled.size) return ls
  const set = new Set(ls)
  for (const l of items(d.layers)) if (enabled.has(enabledLink(l))) set.add(l)
  return [...set]
}
function links(d, ls, action) {
  check(linkActions.includes(action), '未知的图层链接操作')
  const all = items(d.layers)
  if (action === 'link') {
    check(ls.length >= 2, '请先选择两个或更多图层')
    const taken = new Set(all.map((l) => l.linkGroup))
    let id = 1
    while (taken.has(id)) id++
    check(id < 65536, '图层链接数超出范围')
    for (const l of ls) {
      l.linkGroup = id
      l.linkGroupEnabled = true
    }
  } else
    for (const l of ls) {
      if (action === 'unlink') l.linkGroup = 0
      else check(l.linkGroup, '请选择已链接的图层')
      l.linkGroupEnabled = action !== 'disable'
    }
  d.linksChanged = true
  pruneSingleLinks(d)
}
export function pruneSingleLinks(d) {
  const counts = new Map(),
    all = items(d.layers)
  for (const l of all) if (l.linkGroup) counts.set(l.linkGroup, (counts.get(l.linkGroup) || 0) + 1)
  for (const l of all)
    if (l.linkGroup && counts.get(l.linkGroup) <= 1) {
      l.linkGroup = 0
      l.linkGroupEnabled = true
      d.linksChanged = true
    }
}
// Groups occupy two records. The opening section divider has its own slot
// in both resource tables and can carry independent original values.
export function saveLinks(d, bytes) {
  if (!d.linksChanged) return bytes
  const scan = scanPSD(bytes)
  const old = new Map(
    resources(bytes, scan)
      .filter((r) => r.standard)
      .map((r) => [r.id, r.payload]),
  )
  const count = scan.records.length
  const field = (id, stride, init) => {
    const prior = old.get(id)
    if (prior) check(prior.length === count * stride, '图层链接表与实际图层数不匹配')
    return prior ? new Uint8Array(prior) : new Uint8Array(count * stride).fill(init)
  }
  const ids = field(1026, 2, 0),
    enabled = field(1072, 1, 1),
    v = view(ids)
  let i = 0
  function write(list) {
    for (const l of list) {
      if (l.children) {
        check(scan.records[i++]?.divider === 3, '链接表的分组位置无效')
        write(l.children)
      }
      v.setUint16(i * 2, l.linkGroup || 0)
      enabled[i++] = Number(l.linkGroupEnabled !== false)
    }
  }
  write(d.layers)
  check(i === count, '图层链接索引与序列不符')
  return replaceResources(
    bytes,
    scan,
    new Map([
      [1026, ids],
      [1072, enabled],
    ]),
  )
}
export function refreshLocks(list, parent = false) {
  for (const l of list) {
    l.locked = parent || !!l.protected?.all
    if (l.children) refreshLocks(l.children, l.locked)
  }
}
function protect(l, options, mark) {
  check(
    options && typeof options === 'object' && !Array.isArray(options) && Object.keys(options).length,
    '请提供锁定参数',
  )
  const next = { ...l.protected }
  for (const [key, val] of Object.entries(options)) {
    check(Object.hasOwn(lockNames, key), '未知的锁定项目')
    next[key] = checkedBoolean(val)
    if (key === 'transparency') {
      l.transparencyProtected = val
      mark(l, 'lockAlpha')
    }
  }
  l.protected = next
  mark(l, 'protection')
}
export function channelNumber(mode) {
  return mode === 'CMYK' ? 4 : ['Grayscale', 'Duotone'].includes(mode) ? 1 : 3
}
export function blendRange(l, i) {
  const b = l.blendingRanges,
    r = b?.ranges?.[i - 1]
  return {
    source: (i === 0 ? b?.compositeGrayBlendSource : r?.sourceRange) || neutral,
    underlying: (i === 0 ? b?.compositeGraphBlendDestinationRange : r?.destRange) || neutral,
  }
}
function handle(v) {
  check(
    Array.isArray(v) && v.length === 4 && v.every((a, i) => !i || a >= v[i - 1]),
    '混合颜色带需要四个从小到大的阈值',
  )
  return v.map((a) => number(a, 0, 255, true))
}
function ranges(d, l, values) {
  const count = channelNumber(d.mode)
  check(Array.isArray(values) && values.length && values.length <= count + 1, '混合通道数错误')
  let { source: gray, underlying: back } = blendRange(l, 0)
  const list = Array.from({ length: Math.max(l.blendingRanges?.ranges.length || 0, count) }, (_, i) => {
    const { source, underlying } = blendRange(l, i + 1)
    return { sourceRange: source, destRange: underlying }
  })
  const seen = new Set()
  for (const v of values) {
    const channel = typeof v.channel === 'string' ? rangeKeys.indexOf(v.channel) : v.channel
    number(channel, 0, count, true)
    check(!seen.has(channel) && (v.source !== undefined || v.underlying !== undefined), '重复或空的混合通道')
    seen.add(channel)
    if (channel === 0) {
      if (v.source !== undefined) gray = handle(v.source)
      if (v.underlying !== undefined) back = handle(v.underlying)
    } else {
      const r = list[channel - 1]
      if (v.source !== undefined) r.sourceRange = handle(v.source)
      if (v.underlying !== undefined) r.destRange = handle(v.underlying)
    }
  }
  l.blendingRanges = {
    compositeGrayBlendSource: gray,
    compositeGraphBlendDestinationRange: back,
    ranges: list,
  }
}
export function advancedSettings(d, l, o, mark) {
  if (o.blendIf !== undefined) {
    ranges(d, l, o.blendIf)
    mark(l, 'blendingRanges')
  }
  if (o.excludeChannels !== undefined) {
    const list = o.excludeChannels,
      count = channelNumber(d.mode)
    check(
      Array.isArray(list) && new Set(list).size === list.length && list.length <= count,
      '请勿重复设置通道',
    )
    l.channelBlendingRestrictions = list.map((n) => number(n, 0, count - 1, true))
    mark(l, 'brst')
  }
  if (o.knockout !== undefined) {
    const depth = knockoutNames.indexOf(o.knockout)
    check(depth >= 0, '未知的挖空选项')
    l.knockout = !!depth
    l.knockoutDepth = depth
    mark(l, 'knko')
  }
  for (const [key, tag] of Object.entries(advancedKeys)) {
    const field = key === 'blendClippendElements' ? 'blendClippedElements' : key
    if (o[field] !== undefined) {
      l[key] = checkedBoolean(o[field])
      mark(l, tag)
    }
  }
  d.recompose = true
}
export function layerOptions(d, o, { locate, mark }) {
  const list = o.ids ?? [o.id]
  check(Array.isArray(list) && list.length > 0 && new Set(list).size === list.length, '请指定要修改的图层')
  const ls = list.map((id) => locate(d, id).l)
  if (o.link !== undefined) links(d, ls, o.link)
  for (const l of ls) {
    if (o.label !== undefined) {
      check(Object.hasOwn(labelNames, o.label), '未知图层标记颜色')
      l.layerColor = o.label
      mark(l, 'label')
    }
    if (o.unlockBackground) {
      check(l.background, '当前图层已是普通图层')
      l.background = false
      l.transparencyProtected = false
      l.protected = { ...l.protected, transparency: false, position: false, all: false }
      mark(l, 'regularLayer', 'position', 'protection', 'lockAlpha')
    }
    if (o.protect !== undefined) protect(l, o.protect, mark)
  }
  if (o.protect !== undefined || o.unlockBackground) refreshLocks(d.layers)
  return ls.at(-1).id
}
// ag-psd models knko as a boolean. Preserve its three numeric PSD states.
export function prepareKnockouts(fresh, plan) {
  if (!plan.some((p) => p.knockoutDepth === 2)) return
  const scan = scanPSD(fresh)
  for (const [i, p] of plan.entries()) {
    if (p.knockoutDepth !== 2) continue
    const tag = scan.records[i]?.blocks.find((t) => t.key === 'knko')
    check(tag?.length >= 1, '缺少深挖空记录')
    fresh[tag.data] = 2
  }
}
export function layerDetails(l) {
  const fields = {}
  if (l.layerColor && l.layerColor !== 'none') fields.label = l.layerColor
  if (l.background) fields.background = true
  if (l.protected || l.transparencyProtected) fields.protect = layerLocks(l)
  if (l.linkGroup) fields.link = { group: l.linkGroup, enabled: l.linkGroupEnabled !== false }
  if (l.channelBlendingRestrictions?.length) fields.excludeChannels = l.channelBlendingRestrictions
  if (l.knockout) fields.knockout = knockoutNames[l.knockoutDepth || 1]
  for (const key of Object.keys(advancedKeys))
    if (l[key] !== undefined) fields[key === 'blendClippendElements' ? 'blendClippedElements' : key] = l[key]
  if (l.blendingRanges) {
    const n = l.blendingRanges.ranges.length + 1
    const arr = Array.from({ length: n }, (_, channel) => ({ channel, ...blendRange(l, channel) }))
    fields.blendIf = arr.filter(
      (item) =>
        item.source.some((x, i) => x !== neutral[i]) || item.underlying.some((x, i) => x !== neutral[i]),
    )
    if (!fields.blendIf.length) delete fields.blendIf
  }
  return fields
}
