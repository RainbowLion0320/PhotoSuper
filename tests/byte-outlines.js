// At each opacity the fill and stroke share the same oblique boundaries.
// The half-pixel edge can cover the same texel as the outside of the path.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const levels = [
  255, 0, 1, 32, 89, 90, 117, 124, 125, 126, 127, 128, 129, 156, 168, 189,
  199, 217, 230, 235, 244, 254, 74, 84, 109, 145, 202, 233, 60, 49, 15, 191,
]
export function* outlineCards() {
  const points = [[5, 38], [43, 3], [107, 48], [61, 107], [7, 81]]
  for (const strokeWidth of [0.5, 1, 1.5, 2]) {
    for (const position of ['outside', 'inside']) {
      const doc = createDocument(1024, 512)
      for (const [i, k] of levels.entries()) {
        const x = i % 8 * 128 + 8, y = Math.floor(i / 8) * 128 + 8
        const knots = points.map(([u, v]) => [x + u, y + v])
        if (i % 2) knots.reverse()
        const stops = [0, 1].map(() => ({ color: '#ff0000', opacity: k / 255 }))
        applyOperation(doc, {
          op: 'shape', name: 'Opacity ' + k, kind: 'path', paths: [{ knots }],
          gradient: { style: 'linear', angle: 61, dither: false, stops },
          strokeColor: '#000000', strokeWidth, position,
        })
      }
      yield [position + '-' + strokeWidth * 10 + '.psd', doc]
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of outlineCards()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
