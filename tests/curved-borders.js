import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
// Counterclockwise outer circles and two curved, oppositely wound cutouts.
// The vertical extrema may lie on either side of a stored anchor.
// Repeat each opaque shape with a translucent, constant-color gradient.
const root = process.argv[2]
mkdirSync(root)
mkdirSync(root + '/input')
mkdirSync(root + '/rebuilt')
const cases = []
const angles = [0, 9, 18, 30, 40.125, 49.875, 57, 86]
const diameters = [23, 24, 33, 46]
const cell = 64
for (let position of ['inside', 'outside', 'plain'])
  for (let alignPixels of [false, true]) {
    let doc = createDocument(cell * angles.length, cell * 8, null)
    for (let row = 0; row < 8; row++)
      for (let [col, angle] of angles.entries()) {
        let dia = diameters[row % 4],
          r = dia / 2,
          x = cell * col + Math.floor((cell - dia) / 2) + r,
          y = cell * row + Math.floor((cell - dia) / 2) + r
        function ring(rr, sense, offset = 0) {
          let knots = Array.from({ length: 4 }, (_, i) => {
            let a = ((angle + offset + i * 90 * sense) * Math.PI) / 180
            let c = Math.cos(a),
              s = Math.sin(a),
              k = rr * sense * 0.5522847498307936
            let u = x + rr * c,
              v = y + rr * s
            return [u + k * s, v - k * c, u, v, u - k * s, v + k * c]
          })
          return { knots }
        }
        function hole(deg) {
          let shape = []
          let v = r * 0.76,
            g = r * 0.14,
            theta = Math.acos(g / v),
            arc = theta / 2
          for (let i = 0; i < 3; i++) {
            let a = ((angle + deg) * Math.PI) / 180 + (i - 1) * theta
            let a1 = (4 / 3) * Math.tan(arc / 2) * v,
              u = x + v * Math.cos(a),
              w = y + v * Math.sin(a)
            let dx = -a1 * Math.sin(a),
              dy = a1 * Math.cos(a)
            shape.push([u - (i ? dx : 0), w - (i ? dy : 0), u, w, u + (i < 2 ? dx : 0), w + (i < 2 ? dy : 0)])
          }
          return { knots: shape }
        }
        let paths = [ring(r, -1), hole(0), hole(180)]
        applyOperation(doc, {
          op: 'shape',
          kind: 'path',
          paths,
          name: row + '-' + col,
          alignPixels,
          ...(row < 4
            ? { color: '#ff0000' }
            : {
                gradient: {
                  style: 'linear',
                  angle: 67,
                  dither: false,
                  stops: [0, 1].map(() => ({ color: '#ff0000', opacity: [0.21, 0.39, 0.6, 0.871][row - 4] })),
                },
              }),
          strokeColor: '#000000',
          strokeWidth: position === 'plain' ? 0 : 1,
          position: position === 'plain' ? 'inside' : position,
        })
      }
    const file = position + '-' + Number(alignPixels) + '.psd'
    const bytes = saveDocument(doc)
    const copy = verifySaved(doc, bytes)
    writeFileSync(root + '/input/' + file, bytes, { flag: 'wx' })
    for (const l of copy.layers)
      if (l.vectorFill) {
        applyOperation(copy, {
          op: 'editShape',
          id: l.id,
          strokeColor: '#000000',
          strokeEnabled: position !== 'plain',
        })
      }
    const rebuilt = saveDocument(copy)
    verifySaved(copy, rebuilt)
    writeFileSync(root + '/rebuilt/' + file, rebuilt, { flag: 'wx' })
    cases.push({ file, position, alignPixels })
  }
writeFileSync(root + '/input/cases.json', JSON.stringify(cases))
