// Use synthetic working copies only. Run once to create controls, once
// after Photoshop has authored them, and once after its re-edit pass.
import '../cli/engine.js'
import { existsSync, mkdirSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createDocument, openDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const root = process.argv[2]
if (!root) throw Error('Specify a new test directory')
const returned = existsSync(join(root, 'returned'))
const author = existsSync(join(root, 'authored'))
const phase = returned ? 'back' : author ? 'edited' : 'initial'
if (!author) mkdirSync(root)
const folder = join(root, phase)
mkdirSync(folder)
const prices = [
  ['0123456789', '9637418520'],
  ['2026-04-18', '2028-04-16'],
  ['Price $38.83', 'Price $83.38'],
  ['03:37:42', '07:32:43'],
  ['12399.00', '12899.00'],
  ['SALE 12.50', 'SALE 15.20'],
]
const differentLengths = [
  ['Price $38.83', 'Price $338.83'],
  ['1,100.11', '100.11'],
  ['25%', '225%'],
  ['2026-04-18', '2026-4-8'],
]
const fonts = [
  'ArialMT',
  'Arial-BoldMT',
  'CourierNewPSMT',
  'TimesNewRomanPSMT',
  'Consolas',
  'MicrosoftYaHei',
  'SegoeUI',
  'SimSun',
]
const sizes = [18, 24, 31, 37, 46, 55, 64, 72, 25, 32, 44, 57]
const manifest = []
for (const depth of [8, 16]) {
  const name = 'digits-' + depth + '.psd'
  const d = author
    ? openDocument(read(join(root, returned ? 'returned' : 'authored', name)))
    : createDocument(790, 130, '#163346', { depth })
  const store = (file, b) => write(join(folder, file), b, { flag: 'wx' })
  const rows = []
  const jobs = []
  for (const [i, font] of fonts.entries())
    for (const [j, size] of sizes.entries()) {
      const index = j < 8 ? i * 8 + j : 64 + i * 4 + j - 8
      const [source, target] = j < 8 ? prices[(i + 2 * j) % prices.length] : differentLengths[(i + j) % 4]
      const label = 'Figure' + String(index + 100)
      const row = { label, source, target, font, size }
      rows.push(row)
      if (!author)
        edit(d, {
          op: 'text',
          text: 'Test',
          name: label,
          x: 15 + ((j + 2 * i) % 4) / 4,
          y: 95 + (index % 3) / 4,
          size,
          font,
          color: ['#f5af60', '#e3f2ff', '#c4ed80', '#ffffff'][index % 4],
          antiAlias: 'smooth',
        })
      else {
        const l = d.layers.find((l) => l.name === label)
        assert.equal(l.text.text, returned ? target + '!' : source, label)
        assert.equal(l.text.style.font.name, font)
        if (!returned) assert.ok(l.text.composedLines?.length)
        jobs.push({ op: 'editText', id: l.id, text: returned ? target + '?' : target })
      }
    }
  if (author && !returned) {
    // A second edit from the same loaded document, using the same fonts
    // and writer, without Photoshop's composed line hints for comparison.
    const fresh = openDocument(d.original)
    for (const l of fresh.layers) if (l.text) delete l.text.composedLines
    for (const op of jobs) edit(fresh, op)
    store('redrawn-' + name, saveDocument(fresh))
  }
  for (const op of jobs) edit(d, op)
  const b = saveDocument(d)
  const reloaded = verifySaved(d, b)
  for (const item of rows) {
    const t = reloaded.layers.find((l) => l.name === item.label).text
    assert.equal(t.text, author ? item.target + (returned ? '?' : '') : 'Test')
    assert.equal(t.style.font.name, item.font)
  }
  store(name, b)
  if (author && !returned) {
    // Type the previous values again without invoking Undo. No stale
    // placement, glyph stencil, type descriptor or channel may survive.
    for (const [i, job] of jobs.entries()) edit(d, { ...job, text: rows[i].source })
    const restored = saveDocument(d)
    assert.equal(Buffer.compare(restored, d.original), 0, 'restored bytes ' + name)
    store('restored-' + name, restored)
  }
  manifest.push({ name, rows })
}
write(join(folder, 'cases.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
console.log(
  phase,
  manifest.length,
  'documents',
  manifest.reduce((n, v) => n + v.rows.length, 0),
  'titles',
)
