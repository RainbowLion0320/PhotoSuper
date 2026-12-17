import '../cli/engine.js'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, saveDocument, openDocument, applyOperation as edit } from '../core/document.js'
import { pdfBook } from '../core/pdf-write.js'
import { tiffBook } from '../core/tiff-write.js'
import { file, preset } from './migration-batch-fixture.js'
import { settingsFixture } from './csf-fixture.js'
import { localCMYK } from './local-cmyk.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { verifySaved } from '../core/audit.js'

export function migrationSample(
  mode = 'RGB',
  depth = 32,
  { psb = false, blocked = false, profileData } = {},
) {
  const d = createDocument(144, 84, '#237fbd', { mode, depth, psb })
  if (profileData) edit(d, { op: 'colorProfile', action: 'assign', profileData })
  edit(d, { op: 'rect', name: 'Swatch', x: 8, y: 6, width: 58, height: 39, color: '#c65c31' })
  edit(d, { op: 'adjustment', kind: 'vibrance', name: 'Color', settings: { vibrance: 58 } })
  if (mode === 'RGB' && depth === 32) {
    const id = edit(d, { op: 'adjustment', kind: 'invert', name: 'Inverse <A>' })
    edit(d, { op: 'set', id, visible: false })
  }
  edit(d, {
    op: 'text',
    name: 'Headline',
    text: 'EDIT',
    font: 'ArialMT',
    x: 12,
    y: 72,
    size: 21,
    color: '#f4eadf',
  })
  if (blocked) edit(d, { op: 'slice', action: 'fromLayer', id: 1 })
  return saveDocument(d)
}
export function deliveryFixture() {
  const print = migrationSample('CMYK', 8)
  const pages = [{ doc: openDocument(print), name: 'Print' }]
  return [
    file(migrationSample('RGB', 32, { psb: true }), 'Design/HDR.psb'),
    file(migrationSample('Lab', 16), 'Design/Lab.psdt'),
    file(print, 'Design/Print.pdd'),
    file(migrationSample('RGB', 8), 'Design/RGB.psd'),
    file(migrationSample('RGB', 32, { blocked: true }), 'Design/Slices.psd'),
    file(tiffBook(pages, { layers: true }), 'Design/TIFF.tif'),
    file(pdfBook(pages, { layers: true }).bytes, 'Design/PDF.pdf'),
  ]
}

async function revise(root) {
  const folder = join(root, 'edited', 'input')
  const rows = JSON.parse(readFileSync(join(root, 'input', 'cases.json')))
  mkdirSync(folder, { recursive: true })
  for (const row of rows) {
    assert.match(row.file, /^edge-delivery-\d+-[0-5]\.ps[bd]$/)
    const name = row.file.replace(/\.psb$/, '.psd')
    const d = openDocument(readFileSync(join(root, 'returned', name)))
    assert.equal(d.layers.at(-1).text.text.trim(), 'NEXT')
    const layer = d.layers[0]
    const target = row.protected ? await openContents(d, layer) : { doc: d }
    const inner = target.doc
    const adjustment = inner.layers.find((l) => l.adjustment?.type === 'vibrance')
    assert.equal(adjustment.adjustment.vibrance, 58)
    edit(inner, { op: 'editAdjustment', id: adjustment.id, kind: 'vibrance', settings: { vibrance: -27 } })
    if (row.protected) edit(d, updateContents(layer.id, inner, target.file))
    const data = saveDocument(d)
    const saved = verifySaved(d, data)
    assert.equal(saved.layers.at(-1).text.text.trim(), 'NEXT')
    writeFileSync(join(folder, name), data, { flag: 'wx' })
  }
  writeFileSync(join(folder, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
  console.log(rows.length + ' editable copies')
}

async function generate(root) {
  mkdirSync(join(root, 'Design'), { recursive: true })
  for (const item of deliveryFixture())
    writeFileSync(join(root, item.relativePath), new Uint8Array(await item.arrayBuffer()), { flag: 'wx' })
  writeFileSync(join(root, 'fonts.json'), JSON.stringify(preset), { flag: 'wx' })
  if (existsSync(localCMYK))
    writeFileSync(join(root, 'print.csf'), settingsFixture({ wCMY: readFileSync(localCMYK) }), { flag: 'wx' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2] || 'output/playwright/delivery'
  if (process.argv[3] === '--edit') await revise(root)
  else await generate(root)
}
