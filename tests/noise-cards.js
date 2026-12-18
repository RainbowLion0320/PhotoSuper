// Seeded noise gradients over opaque rectangles. Each row samples every
// table index from 0 through 4095, at fixed width in all three RGB depths.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const ranges = [
  [[0, 0, 0, 0], [1, 1, 1, 1]],
  [[0.22, 0.33, 0.38, 0], [0.71, 0.59, 0.73, 1]],
  [[0, 0.5, 0.5, 0], [1, 0.5, 0.5, 1]],
  [[0.55, 0, 0.5, 0], [0.55, 1, 0.5, 1]],
  [[0.55, 0.5, 0, 0], [0.55, 0.5, 1, 1]],
]
export function* noiseCards() {
  for (const colorModel of ['rgb', 'lab']) {
    for (const depth of [8, 16, 32]) {
      const w = 4096, h = 3
      const seeds = [-8356723, 6021, 98811394, -191979191, 1009]
      const doc = createDocument(w, h * ranges.length * seeds.length, '#000000', { depth })
      let y = 0
      for (const [min, max] of ranges) {
        for (const [index, randomSeed] of seeds.entries()) {
          const id = applyOperation(doc, {
            op: 'rect', color: '#119900', x: 0, y, width: w, height: h,
          })
          const noise = {
            colorModel, randomSeed, min, max, restrictColors: index % 2 === 0,
            roughness: [0.25, 0.5, 0.75, 0.875, 1][index], addTransparency: false,
          }
          applyOperation(doc, {
            op: 'effect', id, kind: 'gradientOverlay', gradient: { noise }, method: 'classic',
            angle: 0, style: 'linear', align: true, scale: 1, opacity: 1, dither: false,
          })
          y += h
        }
      }
      yield [colorModel + '-' + depth + '.psd', doc]
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of noiseCards()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, depth: doc.depth, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
