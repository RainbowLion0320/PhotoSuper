// Eight directions across a polygon with mitered corners. Reverse the
// winding for alternate shapes and test independent opacity dithering.
import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, openDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export function* outlineGradients() {
  const points = [[5, 38], [43, 3], [107, 48], [61, 107], [7, 81]]
  for (const dither of [false, true]) {
    const strokeWidth = 1
    for (const position of ['outside', 'inside']) {
      const doc = createDocument(1024, 512)
      for (let i = 0; i < 32; i++) {
        const x = i % 8 * 128 + 8, y = Math.floor(i / 8) * 128 + 8
        const knots = points.map(([u, v]) => [x + u, y + v])
        if (i % 2) knots.reverse()
        const stops = [0, 1].map((opacity) => ({ color: '#ff0000', opacity }))
        applyOperation(doc, {
          op: 'shape', name: 'Gradient ' + i, kind: 'path', paths: [{ knots }],
          gradient: { style: 'linear', angle: (i % 8) * 15, dither, stops },
          strokeColor: '#000000', strokeWidth, position,
        })
      }
      yield [position + '-' + (dither ? 'dither' : 'plain') + '.psd', doc]
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  if (process.argv.includes('--redraw')) {
    const cases = JSON.parse(readFileSync(join(root, 'input', 'cases.json')))
    const dir = join(root, 'redraw')
    mkdirSync(dir)
    for (const { file } of cases) {
      if (!/^(inside|outside)-(plain|dither)\.psd$/.test(file)) throw Error('Unexpected case name')
      const doc = openDocument(readFileSync(join(root, 'returned', file)))
      applyOperation(doc, { op: 'rebuildComposite' })
      const bytes = saveDocument(doc)
      verifySaved(doc, bytes)
      writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    }
    process.exit(0)
  }
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of outlineGradients()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
