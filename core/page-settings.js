import { check, number, color } from './surface.js'
import { be16, be32, resources, replaceResources, signature, view } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { parseHex, hexColor } from './colors.js'
import { scanPSD } from './preserve.js'
import { uniqueId } from './smart.js'
import { project } from './projective.js'

const locations = (v) => Math.round(number(v, -1000000, 1000000) * 32) / 32
export const guideDirections = ['horizontal', 'vertical']
export function pageSettings(d, psd) {
  const info = psd.imageResources
  d.resolution = info?.resolutionInfo?.horizontalResolution
  d.resolutionY = info?.resolutionInfo?.verticalResolution
  d.guides =
    info?.gridAndGuidesInformation?.guides?.map((g) => ({
      ...g,
      color: g.color ? hexColor(g.color) : undefined,
    })) || []
  d.grid = info?.gridAndGuidesInformation?.grid
  d.artboards = psd.artboards
}
export function editGuides(d, o) {
  let list = [...(d.guides || [])]
  const scope = d.layers.find((l) => l.id === o.boardId)?.artboard?.rect
  if (o.boardId != null) check(scope, '找不到参考线所属的画板')
  const record = (v, base = {}) => {
    const direction = v.direction ?? base.direction
    check(guideDirections.includes(direction), '请选择水平或垂直参考线')
    return {
      ...base,
      direction,
      location: locations(v.location ?? base.location),
      id: base.id || uniqueId(),
      color: v.color ? color(v.color) : base.color,
    }
  }
  const at = () => number(o.index, 0, list.length - 1, true)
  switch (o.action) {
    case 'add':
      list.push(record(o))
      break
    case 'move': {
      const i = at()
      list[i] = record(o, list[i])
      break
    }
    case 'remove':
      list.splice(at(), 1)
      break
    case 'clear':
      list = []
      break
    case 'layout': {
      if (o.replace !== false && !scope) list = []
      const [t, r, b, l] = (o.margins ?? [0, 0, 0, 0]).map((v) => number(v, 0, 100000))
      const gap = number(o.gutter ?? 0, 0, 100000)
      function axis(direction, count, offset, limit) {
        if (!count) return
        const n = number(count, 1, 256, true)
        const unit = (limit - offset - gap * (n - 1)) / n
        check(unit > 0, '边距与间距超出画布')
        const add = (p) => list.push(record({ direction, location: p, color: o.color }))
        add(offset)
        for (let i = 1; i < n; i++) {
          add(offset + i * unit + (i - 1) * gap)
          if (gap) add(offset + i * (unit + gap))
        }
        add(limit)
      }
      check(o.rows || o.columns, '请设置行数或列数')
      axis('vertical', o.columns, (scope?.left ?? 0) + l, (scope?.right ?? d.width) - r)
      axis('horizontal', o.rows, (scope?.top ?? 0) + t, (scope?.bottom ?? d.height) - b)
      break
    }
    default:
      throw Error('未知参考线操作')
  }
  check(list.length <= 10000, '参考线数量已达上限')
  d.guides = list
  d.guidesChanged = true
  if (o.action !== 'move') d.guideIdsChanged = true
}
export function transformGuides(d, m) {
  if (!d.guides?.length) return
  let changed = false
  d.guides = d.guides.map((g) => {
    const p = g.location
    const v = g.direction === 'vertical'
    // Keep an oblique guide parallel to its ruler when it cannot be
    // represented exactly. Axis-aligned rotations exchange rulers.
    const [x, y] = project(m, v ? p : d.width / 2, v ? d.height / 2 : p)
    const [u, w] = project(m, v ? p : d.width / 2 + 1, v ? d.height / 2 + 1 : p)
    const vertical = Math.abs(u - x) <= Math.abs(w - y)
    const direction = vertical ? 'vertical' : 'horizontal'
    const location = locations(vertical ? x : y)
    changed ||= g.location !== location || g.direction !== direction
    return { ...g, location, direction }
  })
  if (changed) d.guidesChanged = true
}
export function setResolution(d, resolution) {
  if (resolution == null) return
  const value = Math.round(number(resolution, 1, 32000) * 65536) / 65536
  if (d.resolution === value && (d.resolutionY ?? value) === value) return
  d.resolution = d.resolutionY = value
  d.resolutionChanged = true
}
function guideBytes(d, original, withColor) {
  const n = withColor ? 9 : 5
  const list = d.guides || []
  const a = new Uint8Array(16 + n * list.length),
    v = view(a)
  v.setUint32(0, withColor ? 2 : 1)
  v.setUint32(4, d.grid?.horizontal ?? 576)
  v.setUint32(8, d.grid?.vertical ?? 576)
  v.setUint32(12, list.length)
  list.forEach((g, i) => {
    const at = 16 + i * n
    v.setInt32(at, Math.round(g.location * 32))
    a[at + 4] = Number(g.direction === 'horizontal')
    if (withColor) {
      const { r, g: green, b } = parseHex(g.color || '#00ffff')
      a.set([(!d.guideIdsChanged && original?.[at + 5]) || 0, r, green, b], at + 5)
    }
  })
  return a
}
export function savePageSettings(d, bytes) {
  if (!d.resolutionChanged && !d.guidesChanged) return bytes
  const scan = scanPSD(bytes)
  const previous = new Map(
    resources(bytes, scan)
      .filter((r) => r.standard)
      .map((r) => [r.id, r.payload]),
  )
  const edits = new Map()
  if (d.resolutionChanged) {
    const record = previous.get(1005)
    const fixed = be32(Math.round(d.resolution * 65536))
    if (record?.length >= 16) {
      const a = new Uint8Array(record)
      a.set(fixed, 0)
      a.set(fixed, 8)
      edits.set(1005, a)
    } else edits.set(1005, concatBytes([fixed, be16(1), be16(1), fixed, be16(1), be16(1)]))
  }
  if (d.guidesChanged) {
    edits.set(1032, guideBytes(d, previous.get(1032), false))
    if (previous.has(1092) || d.guides.some((g) => g.color))
      edits.set(1092, guideBytes(d, previous.get(1092), true))
    if (d.guideIdsChanged) {
      const nul = '00000000-0000-0000-0000-000000000000'
      const ascii = (s) => concatBytes([be32(s.length), signature(s)])
      const ids = d.guides.map((g) => g.id)
      edits.set(
        1097,
        ids.length && ids.every(Boolean)
          ? concatBytes([be32(ids.length), ...ids.flatMap((id) => [ascii(id), be32(0), ascii(nul)])])
          : null,
      )
    }
  }
  return replaceResources(bytes, scan, edits)
}
