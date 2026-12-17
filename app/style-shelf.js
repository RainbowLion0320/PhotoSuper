import { createDocument, applyOperation as apply } from '../core/document.js'
import { check } from '../core/surface.js'
import { stylesFromLayers, readASL, writeASL, subsetStyles } from '../core/style-library.js'
import { unframePattern } from '../core/pattern-library.js'
import { contourPresets } from '../core/style-contour.js'

let clipboard
export function copyStyle(doc, l) {
  check(l.effects, '当前图层没有可复制的样式')
  // Detach the clipboard from the original document, including typed-array
  // views that could otherwise retain the entire PSD after closing its tab.
  clipboard = writeASL(stylesFromLayers(doc, [l], false))
}
export function pasteStyle(ids) {
  check(clipboard, '请先拷贝图层样式')
  return { op: 'layerStyle', action: 'apply', library: readASL(clipboard), ids, blending: false }
}
const shadow = { kind: 'dropShadow', distance: 5, size: 10, angle: 123, opacity: 0.35, color: '#0b1424' }
const shine = { kind: 'bevel', size: 5, highlightOpacity: 0.7, shadowOpacity: 0.4, altitude: 45 }
const glow = { kind: 'outerGlow', color: '#72e9ff', size: 18, spread: 18, opacity: 0.9 }
const fill = (from, to, angle = 90) => ({ kind: 'gradientOverlay', from, to, angle, method: 'perceptual' })
const stroke = (color, size, position = 'inside') => ({ kind: 'stroke', size, color, position })
const effects = [
  ['柔和投影', shadow, { ...shadow, index: 1, distance: 13, size: 23, opacity: 0.2 }],
  ['浮雕', shine, shadow],
  ['浅色细边', stroke('#f9fbfd', 2), { ...shadow, size: 5, distance: 3 }],
  ['青蓝流光', fill('#1551b2', '#51edd7', 45), glow],
  ['落日', fill('#ed505f', '#ffb350'), shadow],
  ['墨色浮雕', { ...shine, direction: 'down', strength: 2, soften: 1 }, fill('#15233c', '#536178')],
  ['青瓷', shine, fill('#a5cfc7', '#ebf5ee'), shadow],
  [
    '银色拉丝',
    { ...shine, contour: contourPresets['双环'], size: 7 },
    fill('#777b88', '#ebedef'),
    { kind: 'satin', opacity: 0.2 },
  ],
  [
    '霓虹轮廓',
    stroke('#ddfaff', 2),
    glow,
    { kind: 'innerGlow', color: '#49d9fc', size: 13 },
    fill('#102651', '#164a80'),
  ],
  [
    '渐变双线',
    { kind: 'stroke', from: '#fff5b6', to: '#b3823c', size: 4 },
    { ...stroke('#694c30', 6, 'outside'), index: 1 },
    shadow,
  ],
  ['纸面压印', { ...shine, bevelStyle: 'pillow emboss', size: 4, shadowOpacity: 0.6 }],
  [
    '清透玻璃',
    { ...shine, contour: contourPresets['环形'] },
    stroke('#deeaff', 1),
    { kind: 'innerGlow', size: 14, color: '#f2fcff' },
    shadow,
  ],
]
let builtins
export function builtinStyles() {
  if (!builtins) {
    const d = createDocument(8, 8)
    for (const [name, ...steps] of effects) {
      const id = apply(d, { op: 'layer', name })
      for (const fields of steps) apply(d, { op: 'effect', id, ...fields })
    }
    builtins = stylesFromLayers(d, d.layers.slice(-effects.length), false)
  }
  return builtins
}

let shelf = { entries: [], patterns: [] },
  loading,
  db
function store(mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('presets', mode)
    const req = operation(tx.objectStore('presets'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error || Error('本机预设写入失败'))
  })
}
export function localStyles() {
  loading ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('PhotoSuperStyles', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('presets')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
    .then(async (database) => {
      db = database
      const bytes = await store('readonly', (s) => s.get('library'))
      if (bytes) shelf = readASL(bytes)
    })
    .catch(() => {
      db = null
    })
  return loading.then(() => shelf)
}
export async function updateShelf(item, remove) {
  await localStyles()
  let next
  if (remove != null) {
    const keep = shelf.entries.map((_, i) => i).filter((i) => i !== remove)
    next = keep.length ? subsetStyles(shelf, keep) : { entries: [], patterns: [] }
  } else {
    const patterns = new Map(shelf.patterns.map((p) => [p.pattern.id, p]))
    for (const row of item.patterns) {
      const id = row.pattern.id
      if (patterns.has(id)) {
        const a = unframePattern(patterns.get(id).record),
          b = unframePattern(row.record)
        check(a.length === b.length && a.every((v, i) => v === b[i]), '预设图案标识冲突，已保留原样式库')
      } else patterns.set(id, row)
    }
    next = { entries: [...shelf.entries, ...item.entries], patterns: [...patterns.values()] }
  }
  const bytes = next.entries.length ? writeASL(next) : null
  const copy = bytes ? readASL(bytes) : next
  check(!copy.entries.some((e) => e.error), '样式回读失败，已保留原样式库')
  if (db) await store('readwrite', (s) => (bytes ? s.put(bytes, 'library') : s.delete('library')))
  shelf = copy
  return { library: shelf, persistent: !!db }
}
