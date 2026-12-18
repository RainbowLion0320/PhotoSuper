// Editable RGB overlays. In addition to familiar endpoint pairs, use
// independently seeded, asymmetric stops to expose mid-ramp rounding.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

function samples() {
  const sets = [
    '000000 ffffff', '010101 fefefe', 'ff0000 00ff00', '0000ff ffff00',
    '1034ad e7b063', 'de7443 12d5e6', '0b436d 0b436d', '101010 808080',
    '030303 181818', '7e7e7e 858585', '808080 ffffff', 'c7123e 40a54a 0990dc',
    'edddba 0fab57 109bec ad4a6a', '02fae3 190a7a 9f8563 1100ff 222222',
    '1d3c4e d0c083 ede515 34a588',
  ].map(line => ({ colors: line.split(' '), smoothness: 0 }))
  let state = 95233
  function color() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state >>> 8).toString(16).padStart(6, '0')
  }
  for (let n = 0; n < 54; n++) {
    const length = n < 34 ? 2 : n < 44 ? 3 : 4
    sets.push({ colors: Array.from({ length }, color), smoothness: 1 })
  }
  return sets
}

export function* deviceCards() {
  const sets = samples()
  const width = 4096, height = 4
  for (const method of ['linear', 'perceptual']) {
    for (const depth of [8, 16, 32]) {
      const doc = createDocument(width, sets.length * height, '#030201', { depth })
      for (const [i, { colors, smoothness }] of sets.entries()) {
        const id = applyOperation(doc, {
          op: 'rect', x: 0, y: i * height, width, height, color: '#7f3952', name: 'Strip ' + (i + 1),
        })
        const stops = colors.map(color => ({ color: '#' + color }))
        applyOperation(doc, {
          op: 'effect', id, kind: 'gradientOverlay', style: 'linear', method, angle: 0,
          gradient: { stops, smoothness }, scale: 1, opacity: 1, align: true, dither: false,
        })
      }
      yield [method + '-' + depth + '.psd', doc]
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of deviceCards()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, depth: doc.depth, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
