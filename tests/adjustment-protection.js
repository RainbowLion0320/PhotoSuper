// Build the isolated child twice, before and after Photoshop edits the
// parent. All inputs come from adjustment-handoff.js, never user files.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import {
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
  flatten,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { photoshopRisks } from '../core/adjustment-risk.js'
import { assetById } from '../core/linked-data.js'
import { adjustmentSource } from '../core/adjustment-source.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { modeCopy } from '../app/save-copy.js'

const [root, source] = process.argv.slice(2)
const again = source === '--edit'
const folder = again ? join(root, 'edited') : root
const input = join(folder, 'input')
mkdir(folder)
mkdir(input)
const store = (file, data) => write(join(input, file), data, { flag: 'wx' })
const pick = (d) => d.layers.find((l) => l.placedLayer)
const asset = (d) => assetById(d, pick(d).placedLayer.id).data
const converted = (d) => {
  const id = pick(d).id
  edit(d, { op: 'smartToLayers', id, keepOriginal: false })
  assert.ok(!pick(d))
  return verifySaved(d, save(d))
}
const cases = []
function emit(doc, row, data) {
  const saved = verifySaved(doc, data)
  assert.ok(!photoshopRisks(saved).length)
  assert.equal(saved.layers.length, row.live ? 2 : 1)
  assert.equal(saved.layers[0].type, 'smart')
  const child = open(adjustmentSource(asset(saved)))
  const atRisk = photoshopRisks(child)
  assert.equal(atRisk.length, 1)
  assert.equal(atRisk[0].kind, row.kind)
  assert.equal(atRisk[0].id, row.id)
  const expanded = converted(saved)
  assert.equal(photoshopRisks(expanded).length, 1)
  assert.equal(photoshopRisks(expanded)[0].kind, row.kind)
  const adjustment = flatten(expanded.layers).find((l) => l.adjustment)
  assert.equal(adjustment.name, again ? 'Revised ' + row.kind : 'Sample ' + row.kind)
  store(row.file, data)
  cases.push(row)
}

function generate(row, i, live) {
  const psb = (i % 2 === 0) === live
  const file = (psb ? 'edge-' : '') + 'protect-' + (live ? 'live-' : 'solo-') + i + (psb ? '.psb' : '.psd')
  let doc = open(read(join(source, 'input', row.file)))
  if (live) {
    edit(doc, { op: 'rect', x: 5, y: 11, width: 23, height: 18, color: '#fed62a', name: 'Badge' })
    if (i % 3 === 2) doc = open(save(doc))
  }
  const before = save(doc)
  const opts = { op: 'saveVersion', psb, protectAdjustments: true, photoshop16: doc.depth === 16 }
  const { protection: p, bytes } = modeCopy(doc, opts)
  assert.equal(p.photoshop.length, 1)
  assert.equal(p.remainingLayers, +live)
  assert.equal(p.embeddedLayers, 2)
  assert.equal(p.cached, !live || i % 3 !== 2)
  assert.ok(p.display.max <= 1, file + ' changes ' + p.display.max)
  assert.deepEqual(before, save(doc))
  const saved = open(bytes)
  const test = {
    file,
    live,
    psb,
    source: row.file,
    mode: doc.mode,
    depth: doc.depth,
    kind: row.kind,
    id: p.photoshop[0].id,
    display: p.display,
  }
  emit(saved, test, bytes)
}

function change(kind, mode) {
  return {
    exposure: { exposure: -0.48 },
    vibrance: { vibrance: -19 },
    'hue/saturation': { 'master.hue': 51 },
    'color balance': { 'shadows.cyanRed': 34 },
    'black & white': { tintColor: '#48aacf' },
    'photo filter': { density: 0.82 },
    'channel mixer': mode === 'CMYK' ? { 'black.cyan': 26 } : { 'red.blue': 24 },
    'color lookup': { preset: 'ice', dither: true },
    posterize: { levels: 9 },
    threshold: { level: 81 },
    'gradient map': { from: '#ef4321', to: '#173c44' },
    'selective color': { 'neutrals.c': 43 },
  }[kind]
}
async function revise(row) {
  const result = row.file.replace(/\.psb$/, '.psd')
  const original = read(join(root, 'input', row.file))
  const doc = open(read(join(root, 'native', result)))
  const previous = asset(open(original))
  assert.ok(Buffer.from(previous).equals(asset(doc)))
  const active = doc.layers.at(-1)
  assert.ok(Math.abs(active.opacity - 0.64) < 0.005)
  const obj = pick(doc)
  const { doc: child, file } = await openContents(doc, obj)
  const settings = change(row.kind, row.mode)
  if (settings) edit(child, { op: 'editAdjustment', id: row.id, kind: row.kind, settings })
  else assert.equal(row.kind, 'invert')
  edit(child, { op: 'set', id: row.id, name: 'Revised ' + row.kind, opacity: 0.73 })
  edit(doc, updateContents(obj.id, child, file))
  assert.ok(!Buffer.from(previous).equals(asset(doc)))
  assert.ok(Math.abs(doc.layers.at(-1).opacity - 0.64) < 0.005)
  let bytes = save(doc, { psb: row.psb })
  if (row.depth === 16) bytes = photoshopCopy16(bytes).bytes
  emit(doc, row, bytes)
}
if (again) {
  for (const row of JSON.parse(read(join(root, 'input', 'cases.json')))) await revise(row)
} else {
  const first = JSON.parse(read(join(source, 'input', 'cases.json')))
  for (const [i, row] of first.filter((row) => row.risk).entries())
    for (const live of [true, false]) generate(row, i, live)
}
assert.equal(cases.length, 98)
store('cases.json', JSON.stringify(cases))
console.log(cases.length + ' protected copies, ' + cases.filter((r) => r.psb).length + ' PSB')
