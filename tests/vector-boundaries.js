import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

// Straight segments are controls for the quantization of cubic midpoints.
// Each band contains one shape. Include negative handles even when the
// endpoints are visible, extrema on both axes, and two in-bounds controls.
const edges = [-1, -0.05, -0.34, -0.5, -0.99, -1.354, -2.08, -8.367,
  -12.5, -18.44, -31, -43, -48, -65, 1, 4.35]
const paths = {
  curve: [[26, 0, 47, 0, 69, 0], [94, 21, 94, 42, 94, 58],
    [78, 90, 54, 90, 30, 90], [0, 82, 0, 48, 0, 31]],
  tilted: [[22, -12, 47, 0, 69, 15], [106, 19, 94, 42, 94, 63],
    [78, 90, 54, 90, 30, 90], [-6, 85, 6, 48, -9, 22]],
  arc: [[24, 89, 8, 62, -37, 5], [28, 54, 68, 15, 102, -25], [74, 64, 106, 104, 100, 110]],
  line: [[0, 27], [24, 1], [89, 62], [10, 100]],
}

export function* edgeCards(depths = [8, 32]) {
  for (const depth of depths)
    for (const axis of ['x', 'y'])
      for (const kind of ['ellipse', ...Object.keys(paths)]) {
        const across = axis === 'x'
        const doc = createDocument(across ? 128 : 2048, across ? 2048 : 128, null, { depth })
        for (const [j, t] of edges.entries()) {
          const center = j * 128 + 15 + (j % 2 ? 0.347 : 0)
          const x = across ? t : center, y = across ? center : t
          const knots = paths[kind]?.map(k => k.map((v, i) => v + (i % 2 ? y : x)))
          const geometry = knots ? { kind: 'path', paths: [{ knots }] } :
            { kind: 'ellipse', x, y, width: 94, height: 71 }
          applyOperation(doc, { op: 'shape', name: 'Shape ' + j, ...geometry, color: '#000000' })
        }
        yield [[kind, depth, axis].join('-') + '.psd', doc]
      }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of edgeCards()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, depth: doc.depth, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
