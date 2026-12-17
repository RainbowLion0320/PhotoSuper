import '../cli/engine.js'
import { rebuild } from './shape-redraw.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'

// Keep opaque and stroke-only copies of each component in the same
// document. The host recomputes both caches before resaving the layers.
const root = join(process.argv[2], 'input')
function generate() {
  mkdir(process.argv[2])
  mkdir(root)
  const names = []
  const tile = { kind: 'rectangle', x: 28, y: 32, width: 252, height: 120, radius: [16, 16, 54, 16] }
  const disk = { kind: 'ellipse', x: 52, y: 79, width: 26, height: 26 }
  const hole = { ...disk, operation: 'subtract' }
  const inset = { ...hole, x: 147, y: 62, width: 60, height: 60 }
  const gem = { ...tile, x: 25.25, y: 39.5, width: 116, height: 106, radius: 24 }
  const round = { ...hole, x: 47, y: 63, kind: 'rectangle', width: 53, height: 52, radius: 15 }
  const groups = {
    badge: [tile, hole],
    bent: [gem, round],
    ring: [{ ...disk, x: 107, y: 22, width: 140, height: 140 }, inset],
    holes: [tile, hole, inset],
    islands: [gem, { ...gem, x: 169, operation: 'combine' }],
  }
  for (const position of ['inside', 'outside', 'center']) {
    for (const [k, [base, ...children]] of Object.entries(groups)) {
      const d = create(312, 192, '#855513')
      function layer(name, strokeWidth = 0, fillEnabled = true, dashes) {
        const id = edit(d, {
          op: 'shape',
          name,
          ...base,
          color: '#000000',
          strokeColor: '#ffffff',
          strokeWidth,
          position,
          fillEnabled,
          dashes,
        })
        for (const shape of children) edit(d, { op: 'editShape', id, append: true, ...shape })
      }
      layer('fill')
      for (const width of [1, 3, 5.5]) {
        layer('rim-' + width, width)
        layer('only-' + width, width, false)
      }
      if (position === 'inside') {
        for (const [w, pattern] of [
          [3, [13, 6]],
          [5, [13, 6]],
          [2, [9, 4]],
        ]) {
          layer('dash-' + w, w, true, pattern)
          layer('ink-' + w, w, false, pattern)
        }
      }
      const key = position + '-' + k
      write(join(root, key + '.psd'), save(d))
      names.push(key)
    }
  }
  write(join(root, 'cases.json'), JSON.stringify(names))
  console.log(names.length + ' compound strokes')
}
if (process.argv.includes('--returned')) rebuild(process.argv[2])
else generate()
