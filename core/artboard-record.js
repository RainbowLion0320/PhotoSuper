// Layer artboard data and the document-wide index are separate descriptors.
// Write only changed fields, keeping legacy class names, private keys and
// Photoshop's spelling of guideIndeces.
import { check } from './surface.js'
import { readDescriptor, patchDescriptor, replaceField, tagData } from './descriptor-bytes.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { view } from './resources.js'
const keyOf = (r) => ['artb', 'abdd'].includes(r.key)
const data = (b, r) => b.subarray(r.data, r.data + r.length)
function patchRect(target, rect) {
  const box = readDescriptor(target).at('artboardRect')?.child
  for (const [k, value] of Object.entries({
    'Top ': rect.top,
    Left: rect.left,
    Btom: rect.bottom,
    Rght: rect.right,
  })) {
    const field = box?.at(k)
    check(field && ['doub', 'UntF', 'long'].includes(field.type), '画板边界数据无效')
    if (field.type === 'long') view(target).setInt32(field.data, Math.round(value))
    else view(target).setFloat64(field.end - 8, value)
  }
}
// Coordinates of an existing board are patched with their original unit type.
export function patchBoard(original, old, fresh, next, changes, entry, map) {
  const attrs = changes.has('boardData') || changes.has('boardGuides')
  const bounds = changes.has('artboardBounds')
  if (!attrs && !bounds) return
  const tags = old.blocks.filter(keyOf),
    updated = next.blocks.find(keyOf)
  if (!entry.board) {
    check(attrs, '缺少画板标记')
    for (const r of tags) map.set(r.key, new Uint8Array())
    return
  }
  if (!tags.length) {
    check(updated, '未找到画板数据')
    map.set(updated.key, tagData(updated.key, data(fresh, updated)))
    return
  }
  for (const prior of tags) {
    check(!map.has(prior.key), '画板标记重复')
    const bytes = Uint8Array.from(data(original, prior))
    if (bounds) patchRect(bytes, entry.board.rect)
    let encoded = bytes
    if (attrs) {
      check(updated, '缺少新的画板标记')
      const a = readDescriptor(bytes),
        b = readDescriptor(data(fresh, updated))
      const edits = new Map()
      const keys = new Set(entry.board._edits || [])
      if (changes.has('boardGuides')) keys.add('guideIndeces')
      for (const key of keys) edits.set(key, b.at(key)?.bytes)
      if (edits.size) encoded = patchDescriptor(a, edits)
    }
    map.set(prior.key, tagData(prior.key, encoded, { large: prior.large }))
  }
}
export function saveBoardIndex(d, bytes, fresh) {
  if (!d.boardsChanged || (!d.original && !d.psb)) return bytes
  const get = (b) => scanPSD(b).globalBlocks.filter((r) => r.key === 'artd')
  const old = get(bytes),
    current = get(fresh)
  check(old.length <= 1 && current.length <= 1, '文档画板索引重复')
  let tag = null
  if (d.artboards) {
    check(current[0], '未写入画板索引')
    let body = data(fresh, current[0])
    if (d.original && old.length) {
      const prior = readDescriptor(data(bytes, old[0])),
        latest = readDescriptor(body)
      const edits = new Map()
      for (const k of d.artboards._edits || []) {
        const old = prior.at(k),
          field = latest.at(k)
        if (['autoExpandOffset', 'origin'].includes(k) && old?.child && field?.child) {
          const values = new Map(['Hrzn', 'Vrtc'].map((key) => [key, field.child.at(key)?.bytes]))
          edits.set(k, replaceField(old, patchDescriptor(old.child, values)))
        } else edits.set(k, field?.bytes)
      }
      body = patchDescriptor(prior, edits)
    }
    tag = tagData('artd', body, { global: true, large: d.psb || old[0]?.large || false })
  }
  return replaceGlobalBlocks(bytes, new Map([['artd', tag]]))
}
