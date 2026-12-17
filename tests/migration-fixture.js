import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, applyOperation as edit, renderDocument, saveDocument } from '../core/document.js'

const dir = 'output/playwright/'
mkdirSync(dir, { recursive: true })
const inner = createDocument(54, 40, '#eea86c', { psb: true })
edit(inner, { op: 'shape', kind: 'ellipse', x: 14, y: 7, width: 26, height: 26, color: '#333435' })
const material = { canvas: renderDocument(inner), filename: 'Seal.psb', data: saveDocument(inner) }
writeFileSync(dir + material.filename, material.data)
const d = createDocument(420, 264, '#203846', { depth: 16 })
const type = (text, size, y, font) => edit(d, { op: 'text', text, size, x: 32, y, font, color: '#e2f5ec' })
const title = type('ALPINE', 18, 51, 'ArialMT')
type('MONTE', 62, 119, 'AbsentSuperTest-Bold')
type('STUDIO', 62, 191, 'AbsentSuperTest-Bold')
const group = edit(d, { op: 'group', ids: [title], name: 'Labels' })
const id = edit(d, { op: 'placeSmart', ...material, x: 332, y: 30 })
edit(d, { op: 'duplicate', id })
edit(d, { op: 'placeSmart', ...material, filename: 'Banner.psb', x: 332, y: 182,
  linked: true, linkPath: '../private_external/Banner.psb' })
const locked = d.layers.find((l) => l.id === group)
locked.protected = { all: true }
locked.locked = true
writeFileSync(dir + 'migration.psd', saveDocument(d))
writeFileSync(dir + 'Banner.psb', material.data)
const second = createDocument(48, 61, '#c75d3f', { psb: true })
edit(second, { op: 'shape', kind: 'rectangle', x: 12, y: 8, width: 24, height: 44, color: '#f1ebce' })
const product = { canvas: renderDocument(second), data: saveDocument(second), filename: 'Poster.psb' }
const ref = edit(d, { op: 'placeSmart', ...product, x: 268, y: 120, linked: true, linkPath: '../other/Poster.psb' })
edit(d, { op: 'duplicate', id: ref })
writeFileSync(dir + 'Poster.psb', product.data)
writeFileSync(dir + 'batch-links.psd', saveDocument(d))
for (const name of ['A', 'B']) {
  const folder = dir + 'originals/' + name + '/'
  mkdirSync(folder, { recursive: true })
  writeFileSync(folder + 'Banner.psb', material.data)
  writeFileSync(folder + 'unused.psb', material.data)
}
writeFileSync(dir + 'originals/B/Poster.psb', product.data)
