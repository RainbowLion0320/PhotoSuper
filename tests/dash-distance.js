import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyOperation, createDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { rebuild } from './shape-redraw.js'

// The four straight sides let us measure the displacement after zero,
// one, two and three curves without conflating it with rim antialiasing.
const circle = ((Math.SQRT2 - 1) * 4) / 3
const controls = [
  [16, 32],
  [32, 16],
  [12, 48],
  [31, 89],
  [49, 5],
  [18, 33],
  [23, 61],
  [70, 21],
  [1, 64],
  [27, 27, 0.35],
  [27, 27, 0.66],
  [27, 27, 0.75],
  [27, 27, 0.3, 0.75],
  [38, 50, 0.4, 0.6],
  [34, 45, 0.9, 0.8],
  [64, 64, 0.5],
  [20, 20, 0.35, 0.9],
  [75, 75, 0.4],
  [91, 57, 0.16, 0.25],
]

const radii = [2, 4, 5, 8, 10, 11, 13, 16, 17, 19, 20, 25, 30, 40, 54, 80, 100]
export function dashCurves() {
  return [
    ...radii.map((r) => ({ name: 'radius-' + r, rx: r, ry: r, w: r <= 32 ? 128 : r <= 80 ? 256 : 512 })),
    ...controls.map(([rx, ry, ka = circle, kb = ka], i) => ({
      name: 'curve-' + i,
      rx,
      ry,
      ka,
      kb,
      w: Math.max(rx, ry) <= 29 ? 128 : 256,
    })),
  ]
}
export function dashCurve({ rx, ry, ka, kb, w }, offsets = Array.from({ length: 72 }, (_, i) => i)) {
  const x = 10.25,
    y = 10.125,
    x0 = x + rx,
    y0 = y + ry,
    x1 = x0 + 47,
    y1 = y0 + 51,
    R = x1 + rx,
    B = y1 + ry
  let shape = { kind: 'rectangle', x, y, width: 2 * rx + 47, height: 2 * ry + 51, radius: rx }
  if (ka) {
    const a = rx * ka,
      b = ry * kb
    const knots = [
      [x, y0, x, y0, x, y0 - b],
      [x0 - a, y, x0, y, x0, y],
      [x1, y, x1, y, x1 + a, y],
      [R, y0 - b, R, y0, R, y0],
      [R, y1, R, y1, R, y1 + b],
      [x1 + a, B, x1, B, x1, B],
      [x0, B, x0, B, x0 - a, B],
      [x, y1 + b, x, y1, x, y1],
    ]

    shape = { kind: 'path', paths: [{ knots }] }
  }
  const d = createDocument(w, w, '#030708')
  for (let i of offsets) {
    applyOperation(d, {
      op: 'shape',
      ...shape,
      fillEnabled: false,
      color: '#000000',
      strokeColor: '#ffffff',
      strokeWidth: 2,
      position: 'inside',
      dashes: [7, 5],
      dashOffset: i / 1024,
      name: 'angle-' + i,
    })
  }
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  if (process.argv.includes('--redraw')) rebuild(process.argv[2])
  else {
    mkdirSync(process.argv[2])
    mkdirSync(dir)
    const cases = dashCurves()
    for (let row of cases) {
      const d = dashCurve(row)
      const buf = saveDocument(d)
      verifySaved(d, buf)
      writeFileSync(join(dir, row.name + '.psd'), buf, { flag: 'wx' })
    }
    writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases.map((x) => x.name)))
    writeFileSync(join(dir, 'curves.json'), JSON.stringify(cases))
  }
}
