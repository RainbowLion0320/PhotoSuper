import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export const diameters = [191, 320, 1024, 1680, 2048, 4096]
const curves = {
  ramp: [
    [8, 9, 8, 9, 128, 125],
    [1500, 649, 3742, 720, 3742, 720],
    [3742, 750],
    [8, 750],
  ],
  hill: [
    [12, 743, 12, 743, 460, -211],
    [3392, -211, 3800, 743, 3800, 743],
    [3800, 759],
    [12, 759],
  ],
  wave: [
    [0, 387, 0, 387, 948, -836],
    [2095, 1649, 3840, 379, 3840, 379],
    [3840, 764],
    [0, 764],
  ],
  bow: [
    [10, 8, 10, 8, 6226, 23],
    [6210, 733, 8, 755, 8, 755],
    [5, 453],
  ],
  bend: [
    [24, 5, 24, 5, 608, 7],
    [3600, 259, 3652, 713, 3652, 713],
    [2359, 730],
    [29, 743],
  ],
  loop: [
    [69.1, 184, 69.1, 184, 931, 184],
    [-218, 1756, 1938, 258, 2958, -422],
    [3800, 458, 3800, 458, 3800, 458],
    [3800, 657],
    [6, 630],
  ],
}

export function* largeCurves() {
  for (const size of diameters)
    yield ['wheel-' + size, size, size, { kind: 'ellipse', x: 0, y: 0, width: size, height: size }]
  for (const vertical of [false, true]) {
    const dims = vertical ? [768, 3840] : [3840, 768]
    for (const [name, points] of Object.entries(curves)) {
      const knots = points.map((a) => (vertical ? a.map((_, i) => a[i ^ 1]) : a))
      yield [name + '-' + (vertical ? 'y' : 'x'), ...dims, { kind: 'path', paths: [{ knots }] }]
    }
  }
}

export function vectorDocument(width, height, geometry) {
  const doc = createDocument(width, height, null)
  applyOperation(doc, { op: 'shape', name: 'Outline', color: '#ed9348', ...geometry })
  if (doc.layers.length < 2) applyOperation(doc, { op: 'layer', name: 'Empty' })
  return doc
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  for (const sub of ['input', 'rebuilt']) mkdirSync(join(root, sub))
  const cases = []
  for (const [name, width, height, geometry] of largeCurves()) {
    const file = name + '.psd'
    const doc = vectorDocument(width, height, geometry)
    const bytes = saveDocument(doc)
    const next = verifySaved(doc, bytes)
    writeFileSync(join(root, 'input', file), bytes)
    const l = next.layers.find((l) => l.vectorMask)
    l.canvas = undefined
    l.forceVector = true
    applyOperation(next, { op: 'rebuildComposite' })
    writeFileSync(join(root, 'rebuilt', file), saveDocument(next))
    cases.push({ file, width, height })
  }
  writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
}
