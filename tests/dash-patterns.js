// Dash visibility thresholds, cap advances, seams and odd patterns.
// Keep raw settings even when the rendered pattern becomes solid.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const root = join(process.argv[2], 'input')
mkdirSync(root, { recursive: true })
const names = []
const patterns = [
  [0, 9],
  [0.01, 12],
  [0.11, 9],
  [0.25, 12],
  [0.499, 8],
  [0.5, 8],
  [0.51, 8],
  [1, 8],
  [5, 0],
  [5, 0.49],
  [5, 0.5],
  [5, 0.75],
  [5, 0.999],
  [5, 1],
  [5, 1.25],
  [5, 1.499],
  [5, 1.5],
  [5, 2],
  [1, 1],
  [9, 1],
  [8.5, 1.5],
  [1, 9],
  [4, 6],
  [4, 7, 2],
  [9],
  [0.2, 8, 5, 8],
  [5, 8, 0.2, 8],
  [0, 6, 5, 6],
  [0.3, 7, 0.3, 7],
  [0, 9, 0, 9],
  [0.1, 8, 0.7, 8],
  [0.49, 7, 0.51, 7],
  [4, 0.1, 5, 9, 1, 6],
  [3, 8, 0.3, 9],
  [4, 7, 0.2, 5, 0.2, 6],
  [4, 7, 0.2, 0.1, 3, 6],
  [8, 3, 0.1, 0, 7, 6],
  [2, 9, 4, 8, 5, 0.2],
  [3.25, 9, 0, 5, 3.75, 6],
  [3, 0.49, 6, 7],
  [5, 7, 4, 0.3],
  [5, 0, 7, 0],
  [0, 8, 4, 9, 1, 5],
]
for (const resolution of [72, 144, 300])
  for (const position of ['inside', 'center', 'outside'])
    for (const cap of ['butt', 'round', 'square']) {
      const name = [position, cap, resolution].join('-')
      const d = createDocument(160, 110, '#112233', { resolution })
      for (const [i, dashes] of patterns.entries()) {
        applyOperation(d, {
          op: 'shape',
          kind: 'rectangle',
          x: 20,
          y: 20,
          width: 120,
          height: 70,
          name: 'dash-' + i,
          color: '#000000',
          strokeColor: '#ffffff',
          strokeWidth: 3,
          position,
          cap,
          dashes,
        })
      }
      const bytes = saveDocument(d)
      verifySaved(d, bytes)
      writeFileSync(join(root, name + '.psd'), bytes)
      names.push(name)
    }
writeFileSync(join(root, 'cases.json'), JSON.stringify(names))
console.log(names.length, patterns.length * names.length)
