import { editGuides } from './page-settings.js'
import { check } from './surface.js'
import { project } from './projective.js'
import { uniqueId } from './smart.js'
export const boardLayers = (d) => d.layers.filter((l) => l.artboard)
export const guideIds = (l) => l.artboard?.guideIndices || []
export function setGuideIds(l, ids, mark) {
  if (guideIds(l).join(',') === ids.join(',')) return
  l.artboard = { ...l.artboard, guideIndices: ids }
  mark(l, 'boardGuides')
}
// Remap only the indices that remain after deleting a subset of the global
// guide resource. A reference can be shared between several artboards.
export function pruneGuides(d, removed, mark) {
  if (!removed.size) return
  const keep = new Map(),
    list = []
  for (const [i, g] of (d.guides || []).entries())
    if (!removed.has(i)) {
      keep.set(i, list.length)
      list.push(g)
    }
  d.guides = list
  d.guidesChanged = d.guideIdsChanged = true
  for (const l of boardLayers(d))
    setGuideIds(
      l,
      guideIds(l)
        .map((i) => keep.get(i))
        .filter((i) => i != null),
      mark,
    )
}
export function editBoardGuides(d, o, mark) {
  const boards = boardLayers(d)
  const target = o.boardId != null ? boards.find((l) => l.id === o.boardId) : undefined
  if (o.boardId != null) check(target, '找不到参考线所属的画板')
  const clear = o.action === 'clear' || (o.action === 'layout' && o.replace !== false)
  const single = o.action === 'remove' || o.action === 'move'
  if (target && single) check(guideIds(target).includes(o.index), '该参考线不属于指定画板')
  if (clear && target) {
    const discarded = new Set(guideIds(target))
    for (const l of boards) if (l !== target) for (const i of guideIds(l)) discarded.delete(i)
    setGuideIds(target, [], mark)
    pruneGuides(d, discarded, mark)
  }
  const prior = d.guides?.length || 0
  if (!(target && o.action === 'clear')) editGuides(d, o)
  for (const l of boards) {
    let ids = clear && !target ? [] : guideIds(l)
    if (o.action === 'remove') ids = ids.filter((n) => n !== o.index).map((n) => (n < o.index ? n : n - 1))
    if (target === l && !single)
      ids = ids.concat(
        Array.from({ length: Math.max(0, (d.guides?.length || 0) - prior) }, (_, i) => i + prior),
      )
    setGuideIds(l, ids, mark)
  }
  if (boards.some((l) => l.fields.includes('boardGuides'))) d.layersChanged = true
}
export function duplicateGuides(d, l, mark) {
  const ids = guideIds(l)
  if (!ids.length) return
  const list = [...d.guides]
  const assigned = ids.map((n) => {
    check(!!list[n], '画板参考线索引无效')
    return list.push({ ...list[n], id: uniqueId() }) - 1
  })
  check(list.length <= 10000, '参考线数量已达上限')
  d.guides = list
  d.guidesChanged = d.guideIdsChanged = true
  setGuideIds(l, assigned, mark)
}
export function shiftGuides(d, l, m) {
  const ids = new Set(guideIds(l))
  if (!ids.size) return
  const { left, top } = l.artboard.rect
  d.guides = d.guides.map((g, i) => {
    if (!ids.has(i)) return g
    const v = g.direction === 'vertical',
      x = v ? g.location : left,
      y = v ? top : g.location
    const [a, b] = project(m, x, y),
      [u, w] = project(m, x + (v ? 0 : 1), y + (v ? 1 : 0))
    const vertical = Math.abs(u - a) <= Math.abs(w - b)
    return {
      ...g,
      direction: vertical ? 'vertical' : 'horizontal',
      location: Math.round((vertical ? a : b) * 32) / 32,
    }
  })
  d.guidesChanged = true
}
export function updateBoardIndex(d, data, keys = Object.keys(data)) {
  const prior = d.artboards
  d.artboards = { ...prior, ...data, _edits: [...new Set([...(prior?._edits || []), ...keys])] }
  d.boardsChanged = true
}
export function moveBoardOrigin(d, m) {
  if (!d.artboards) return
  const data = {}
  for (const k of ['origin', 'autoExpandOffset']) {
    const v = d.artboards[k]
    if (!v) continue
    const [horizontal, vertical] = project(m, v.horizontal, v.vertical)
    if (Math.abs(horizontal - v.horizontal) > 1e-6 || Math.abs(vertical - v.vertical) > 1e-6)
      data[k] = { horizontal, vertical }
  }
  if (Object.keys(data).length) updateBoardIndex(d, data)
}
