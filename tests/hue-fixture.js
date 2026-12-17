import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chartDoc } from './lut-fixture.js'
import { applyOperation, saveDocument, openDocument, createDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

export function hueCard() {
  const doc = chartDoc()
  applyOperation(doc, {
    op: 'adjustment',
    kind: 'hue/saturation',
    name: 'HueTarget',
    settings: {
      'reds.a': 318,
      'reds.b': 353,
      'reds.c': 16,
      'reds.d': 49,
      'reds.hue': 29,
      'reds.saturation': -36,
      'cyans.a': 121,
      'cyans.b': 151,
      'cyans.c': 164,
      'cyans.d': 194,
      'cyans.hue': 18,
      'cyans.saturation': -34,
      'cyans.lightness': 13,
      'colorization.hue': 273,
    },
  })
  applyOperation(doc, {
    op: 'adjustment',
    kind: 'selective color',
    name: 'SelectiveTarget',
    settings: { mode: 'absolute', 'neutrals.k': -17, 'reds.c': 11 },
  })
  return doc
}
export function hueFixtures(folder) {
  mkdirSync(folder, { recursive: true })
  const put = (name, bytes) => writeFileSync(join(folder, 'hue-' + name), bytes)
  const bytes = saveDocument(hueCard())
  put('ranges.psd', bytes)
  const row = scanPSD(bytes).records[1].blocks.find((t) => t.key === 'hue2')
  bytes.set(Buffer.from('hue '), row.start + 4)
  bytes[row.data + 3] = 87
  put('legacy.psd', bytes)
  const d = openDocument(bytes)
  applyOperation(d, {
    op: 'editAdjustment',
    kind: 'hue/saturation',
    id: d.layers[1].id,
    settings: { 'reds.d': 61 },
  })
  const edited = saveDocument(d)
  verifySaved(d, edited)
  put('legacy-edit.psd', edited)
  for (const [label, color] of [
    ['green', '#3ade3a'],
    ['blue', '#3344ef'],
    ['red', '#ef3348'],
  ]) {
    const target = createDocument(50, 28, color, { depth: 16, psb: label === 'blue' })
    applyOperation(target, {
      op: 'adjustment',
      kind: 'hue/saturation',
      auto: { method: 'dominant', targets: [{ rank: 1, hue: -22 }] },
    })
    const saved = saveDocument(target)
    verifySaved(target, saved)
    put(label + (target.psb ? '.psb' : '.psd'), saved)
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href)
  hueFixtures(process.argv[2] || 'output/playwright')
