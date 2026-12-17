import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import {
  createDocument,
  applyOperation as edit,
  openDocument,
  locate,
  saveDocument,
} from '../core/document.js'

const dir = 'output/playwright/'
mkdirSync(dir, { recursive: true })
const bilingual = createDocument(760, 230, '#21403b')
edit(bilingual, {
  op: 'text',
  text: 'Paris 汉字 2026',
  size: 44,
  font: 'ArialMT',
  color: '#e4ffff',
  x: 25,
  y: 99,
  spans: [{ start: 7, end: 8, color: '#ff9567' }],
})
writeFileSync(dir + 'glyph-origin.psd', saveDocument(bilingual))
const subset = openDocument(saveDocument(bilingual))
edit(subset, { op: 'mapFonts', mapping: [{ from: 'ArialMT', to: 'MicrosoftYaHei', glyphs: '字汉' }] })
writeFileSync(dir + 'glyph-change.psd', saveDocument(subset))
const original = createDocument(640, 388, '#183e3c')
const type = (text, y, size, font, options = {}) =>
  edit(original, { op: 'text', x: 38, y, text, size, font, color: '#ffeab8', ...options })
const lock = type('FIELD NOTES', 58, 17, 'ArialMT', { tracking: 130 })
type('NORTH', 160, 101, 'PingFangSC-Semibold')
type('Alpha Bravo Gamma', 227, 45, 'ArialMT', {
  spans: [
    { start: 6, end: 11, font: 'Georgia', color: '#90e9d0' },
    { start: 12, end: 17, font: 'Arial-BoldMT' },
  ],
})
edit(original, { op: 'shape', kind: 'rectangle', x: 40, y: 258, width: 550, height: 2, color: '#c8926e' })
type('Alpine study', 320, 28, 'Georgia')
const group = edit(original, { op: 'group', ids: [lock], name: 'Permanent' })
const locked = locate(original, group).l
locked.protected = { all: true }
locked.locked = true
const source = saveDocument(original)
writeFileSync(dir + 'font-origin.psd', source)
const mapping = [
  { from: 'ArialMT', to: 'Georgia' },
  { from: 'Georgia', to: 'ArialMT' },
  { from: 'Arial-BoldMT', to: 'Arial-ItalicMT' },
  { from: 'PingFangSC-Semibold', to: 'MicrosoftYaHei-Bold' },
]
const json = (name, items) =>
  writeFileSync(dir + name + '.json', JSON.stringify({ op: 'mapFonts', mapping: items }, null, 2))
json('font-preset', [...mapping, { from: 'Unused', to: 'ArialMT' }])
json('font-invalid', [...mapping, mapping[0]])
const d = openDocument(source)
const ids = d.layers.filter((l) => l.text).map((l) => l.id)
edit(d, { op: 'mapFonts', mapping, ids })
for (const psb of [true, false])
  writeFileSync(dir + 'font-remap.' + (psb ? 'psb' : 'psd'), saveDocument(d, { psb }))
