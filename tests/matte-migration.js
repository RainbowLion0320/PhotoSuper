// Generate only synthetic color ramps. Run tests/photoshop-reopen.jsx and check-matte-migration.py next.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import '../cli/engine.js'
import { createDocument, applyOperation as edit } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
const root = process.argv[2]
if (!root) throw Error('Pass a new test directory.')
const input = join(root, 'input'),
  cases = []
mkdirSync(root)
mkdirSync(input)
function add(name, d, params) {
  const file = name.replaceAll(' ', '-') + '.psd'
  const bytes = saveDocument(d)
  verifySaved(d, bytes)
  writeFileSync(join(input, file), bytes)
  cases.push({ file, ...params })
}

for (const mode of ['RGB', 'Grayscale', 'Lab', 'CMYK'])
  for (const depth of [8, 16, 32]) {
    if (depth === 32 && !['RGB', 'Grayscale'].includes(mode)) continue
    const d = createDocument(256, 144, null, { depth, mode })
    const canvas = d.layers[0].canvas
    const g = canvas.getContext('2d')
    const pixels = g.createImageData(256, 144)
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 256; x++) {
        const i = (256 * y + x) * 4
        pixels.data.set([224 - y * 5, 7 * y, 96 + y, x], i)
      }
    g.putImageData(pixels, 0, 0)
    attachData(canvas, pixels)
    for (const [i, opacity] of [0.2, 0.48, 0.75, 1].entries()) {
      const id = edit(d, { op: 'rect', x: i * 64 + 5, y: 42, width: 54, height: 91, color: '#1a6c81' })
      edit(d, { op: 'set', id, opacity })
    }
    add('matte-' + mode.toLowerCase() + '-' + depth, d, { mode, depth })
  }
writeFileSync(join(input, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
console.log(cases.length, 'synthetic documents')
