// Separate the outline from the fill by drawing a white stroke on black.
// Include pen paths with no live-shape metadata and reverse windings.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { makeGeometry, transformPaths } from '../core/paths.js'
import { verifySaved } from '../core/audit.js'

const root = join(process.argv[2], 'input')
mkdirSync(root, { recursive: true })
const names = []
const kinds = [
  [7, 7],
  [19.375, 19.375],
  [48, 48],
  [73.25, 73.25],
  [56, 45],
  [58.5, 33.7],
  [16, 70],
  [54, 36, [13, 13, 13, 13]],
  [58, 44, [18.5, 29.2, 16.1, 7.65]],
]
const rotate = (d, shape, deg, reverse) => {
  const c = Math.cos((deg * Math.PI) / 180)
  const s = Math.sin((deg * Math.PI) / 180)
  const paths = transformPaths(makeGeometry(d, shape).vectorMask.paths, [c, s, -s, c, 104.347, 104.726])
  const knots = paths[0].knots.map((k) => k.points)
  if (reverse) {
    knots.reverse()
    for (const p of knots) [p[0], p[1], p[4], p[5]] = [p[4], p[5], p[0], p[1]]
  }
  return { kind: 'path', paths: [{ knots }] }
}
for (const position of ['inside', 'outside', 'center']) {
  for (const strokeWidth of [0.75, 1, 2.375, 3, 6, 11]) {
    const name = position + '-' + strokeWidth.toString().replace('.', 'p')
    const doc = createDocument(208, 208, '#435775')
    for (const [i, [rx, ry, radius]] of kinds.entries()) {
      const shape = {
        kind: radius ? 'rectangle' : 'ellipse',
        x: -rx,
        y: -ry,
        width: rx * 2,
        height: ry * 2,
        radius,
      }
      for (const [label, item] of [
        ['live', { ...shape, x: 104 - rx, y: 104 - ry }],
        ['fraction', rotate(doc, shape, 0, true)],
        ['rotate', rotate(doc, shape, 29, false)],
        ['reverse', rotate(doc, shape, -57, true)],
      ]) {
        applyOperation(doc, {
          op: 'shape',
          name: label + '-' + i,
          ...item,
          color: '#000000',
          strokeColor: '#ffffff',
          strokeWidth,
          position,
        })
      }
    }
    const data = saveDocument(doc)
    verifySaved(doc, data)
    writeFileSync(join(root, name + '.psd'), data)
    names.push(name)
  }
}
writeFileSync(join(root, 'cases.json'), JSON.stringify(names))
console.log(names.length + ' stroke tests')
