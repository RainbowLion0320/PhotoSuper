// Synthetic placement controls, with their source embedded, for
// photoshop-smart-layers.jsx and check-smart-layers.py.
import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  applyOperation as edit,
  createDocument,
  openDocument,
  saveDocument,
  flatten,
  locate,
  renderDocument,
} from '../core/document.js'
import { smartCanvas } from '../core/smart-pixels.js'
import { verifySaved } from '../core/audit.js'
import { compareCanvases } from '../core/difference.js'

const root = process.argv[2]
if (!root) throw Error('Specify a new directory')
const includeWeb = process.argv.includes('--browser')
mkdirSync(root)
for (const dir of ['source', 'input']) mkdirSync(join(root, dir))
function put(dir, name, bytes) {
  writeFileSync(join(root, dir, name + '.psd'), bytes, { flag: 'wx' })
}
function placed(d, child, o) {
  const data = saveDocument(child)
  return edit(d, {
    op: 'placeSmart',
    filename: child.psb ? 'Panel.psb' : 'Panel.psd',
    data,
    canvas: smartCanvas(child),
    x: 48,
    y: 46,
    ...o,
  })
}
function document(name, opts = {}) {
  const { depth = 8, quad, rotation = 0, flipX, resize = false } = opts
  const child = createDocument(160, 96, '#19363c', { psb: true, depth })
  if (!opts.one) {
    edit(child, {
      op: 'shape',
      kind: 'rectangle',
      x: 9,
      y: 9,
      width: 142,
      height: 78,
      radius: [9, 9, 9, 9],
      color: '#286864',
      name: 'Panel',
    })
    if (opts.bleed)
      edit(child, { op: 'rect', x: -18, y: 12, width: 31, height: 67, color: '#e0b273', name: 'Overflow' })
    if (opts.nested) {
      const a = placed(child, createDocument(28, 42, '#e0ab63', { depth }), { x: 118, y: 21, name: 'Icon' })
      edit(child, { op: 'smartFilter', id: a, kind: 'gaussian blur', params: { radius: 1.5 } })
    }
    if (!quad)
      edit(child, {
        op: 'text',
        font: 'ArialMT',
        size: 20,
        x: 24,
        y: 56,
        text: 'FIELD',
        name: 'Headline',
        color: '#edfcde',
      })
  }
  const d = createDocument(336, 228, '#ded4b9', { depth })
  const id = placed(d, child, {
    x: 58,
    y: 54,
    name: 'Card',
    width: resize ? 204 : 160,
    rotation,
    flipX,
    quad,
  })
  if (opts.blend) edit(d, { op: 'set', id, blendMode: 'multiply', opacity: 0.72 })
  if (opts.mask) edit(d, { op: 'mask', id, x: 48, y: 41, width: 148, height: 107 })
  if (opts.blur) edit(d, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 2.25 } })
  return { name, id, bytes: saveDocument(d) }
}
const cases = [
  document('plain'),
  document('single', { one: true }),
  document('mask', { mask: true, blend: true }),
  document('resize', { resize: true }),
  document('angle', { rotation: -16, resize: true }),
  document('mirror', { flipX: true }),
  document('bleed', { bleed: true }),
  document('filter', { blur: true }),
  document('nested', { nested: true }),
  document('deep', { depth: 16, mask: true }),
  document('linear', { depth: 32 }),
  document('tilt', { quad: [42, 50, 244, 34, 221, 168, 79, 146] }),
]
const manifest = []
for (const { name, id, bytes } of cases) {
  put('source', name, bytes)
  for (const placement of ['current', 'original']) {
    const d = openDocument(bytes),
      before = renderDocument(d)
    const target = edit(d, { op: 'smartToLayers', id, placement, keepOriginal: true })
    const layer = locate(d, target).l
    const out = saveDocument(d)
    const saved = verifySaved(d, out)
    assert.ok(locate(saved, id).l.hidden)
    const text = flatten([layer]).find((l) => l.type === 'text')
    const file = name + '-' + placement
    put('input', file, out)
    manifest.push({
      name,
      file,
      placement,
      target,
      text: text?.text.text,
      depth: d.depth,
      metrics: compareCanvases(before, renderDocument(saved)),
    })
  }
}
if (includeWeb) {
  const saved = readFileSync('output/playwright/smart-layers.psd')
  const d = openDocument(saved)
  assert.ok(d.layers.at(-1).children.some((l) => l.text?.text === 'ALPES'))
  put('input', 'browser', saved)
  put('source', 'browser', readFileSync('output/playwright/alpine.psd'))
  manifest.push({ name: 'browser', file: 'browser', placement: 'current', text: 'ALPES', depth: 8 })
}
writeFileSync(join(root, 'cases.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest.length + ' layered conversions')
