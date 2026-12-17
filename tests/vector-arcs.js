import '../cli/engine.js'
import { rebuild } from './shape-redraw.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'

// Long isolated arcs expose the two edges of a stroke independently.
// Include short marks, partial and full quarters, gaps at both ends,
// an offset across a quadrant and a dash longer than the circumference.
function generate() {
  const root = join(process.argv[2], 'input')
  mkdir(process.argv[2])
  mkdir(root)
  const cases = []
  for (const [x, y] of [
    [13, 13],
    [16, 16],
    [25, 25],
    [54, 54],
    [80, 80],
    [130, 130],
    [185, 185],
    [224, 224],
    [90, 70],
    [135, 53],
    [160, 120],
    [65, 140],
  ]) {
    const d = create(x * 2 + 24, y * 2 + 24, '#237972')
    const unit = ((x + y) * Math.PI) / 4
    const lengths = [
      [0, 13],
      [0, 9],
      [6, 13],
      [2, 9],
      [0, 0.125 * unit],
      [0, 0.25 * unit],
      [0, 0.5 * unit],
      [0, 0.75 * unit],
      [0, unit - 1],
      [0, unit + 0.5],
      [0.25 * unit, 0.5 * unit],
      [0.1 * unit, 0.85 * unit],
      [0.75 * unit, 0.5 * unit],
      [0.38 * unit, 0.25 * unit],
      [30, 13],
      [0, unit * 4.2],
    ]
    for (const width of x <= 130 && x === y ? [3, 5] : [2.25, 7])
      for (const [i, [offset, length]] of lengths.entries()) {
        edit(d, {
          op: 'shape',
          kind: 'ellipse',
          x: 12,
          y: 12,
          width: 2 * x,
          height: 2 * y,
          strokeWidth: width,
          fillEnabled: false,
          color: '#000000',
          strokeColor: '#ffffff',
          position: 'inside',
          dashes: [length, 2048],
          dashOffset: -offset,
          name: 'd' + width + '-' + i,
        })
      }
    const key = 'arc-' + x + '-' + y
    cases.push(key)
    write(join(root, key + '.psd'), save(d))
  }
  write(join(root, 'cases.json'), JSON.stringify(cases))
  console.log(cases.length + ' inside dash profiles')
}
if (process.argv.includes('--returned')) rebuild(process.argv[2])
else generate()
