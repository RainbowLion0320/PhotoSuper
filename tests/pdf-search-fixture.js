import '../cli/engine.js'
import { createDocument, applyOperation as edit, saveDocument } from '../core/document.js'
import { pdfBook } from '../core/pdf-write.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
export function card() {
  const d = createDocument(688, 415, '#f5eedb', { resolution: 144 })
  const put = (text, x, y, size, extra = {}) =>
    edit(d, { op: 'text', text, x, y, size, color: '#205954', ...extra })
  put('Morning 2027 · 海岸手册', 50, 78, 38)
  put('Lumière — Bretagne & Café', 51, 127, 25)
  put('第一行标题\n下一行中文和 numbers 45', 52, 197, 24)
  put('Rotate 36°', 407, 237, 26, { matrix: [0.809017, 0.587785, -0.587785, 0.809017, 407, 237] })
  put('A😊B · Æuß · Iñtërnâtiônàl', 53, 339, 24)
  return d
}
export function privateLabels() {
  const d = createDocument(688, 415, '#f5eedb', { resolution: 144 })
  const put = (text, x, y, extra = {}) =>
    edit(d, { op: 'text', text, x, y, size: 25, color: '#205954', ...extra })
  put('PUBLIC / 可检索', 35, 67)
  const hidden = put('HIDDEN_TEXT', 35, 114)
  edit(d, { op: 'set', id: hidden, visible: false })
  const nested = put('GROUP_SECRET', 300, 148)
  const group = edit(d, { op: 'group', ids: [nested], name: 'Closed group' })
  edit(d, { op: 'set', id: group, visible: false })
  put('COVERED_DATA', 32, 199)
  edit(d, { op: 'rect', x: 21, y: 165, width: 224, height: 50, color: '#27423c' })
  put('IDENTICAL_INK', 356, 274, { color: '#f5eedb' })
  const transparent = put('NO_OPACITY', 44, 294)
  edit(d, { op: 'set', id: transparent, opacity: 0 })
  const masked = put('MASKED_SECRET', 30, 352)
  edit(d, { op: 'mask', id: masked, x: 30, y: 310, width: 30, height: 75 })
  put('OFF_PAGE', 658, 335)
  return d
}
export function largeAlphabet() {
  const d = createDocument(1728, 437, '#e8edf0', { resolution: 120 })
  const characters = Array.from({ length: 540 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
  edit(d, {
    op: 'text',
    x: 25,
    y: 76,
    size: 24,
    color: '#282b30',
    text: characters.match(/.{1,56}/g).join('\n'),
  })
  return { doc: d, characters }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(process.argv[2] || 'output/playwright')
  mkdirSync(root, { recursive: true })
  writeFileSync(
    join(root, 'search-alphabet.pdf'),
    pdfBook([{ doc: largeAlphabet().doc }], { searchable: true }).bytes,
  )
  for (const [key, doc] of [
    ['search-card', card()],
    ['search-private', privateLabels()],
  ]) {
    writeFileSync(join(root, key + '.psd'), saveDocument(doc))
    for (const searchable of [false, true]) {
      const { bytes, pages } = pdfBook([{ doc }], { searchable })
      writeFileSync(join(root, key + (searchable ? '-node' : '-flat') + '.pdf'), bytes)
      if (searchable) console.log(key, pages[0].searchable)
    }
  }
}
