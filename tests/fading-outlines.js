// Partially transparent layers with one or two live paints on the same path.
import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export function* fadingOutlines() {
  const levels = [255, 254, 148, 129, 128, 127, 109, 48, 17, 2, 1, 0]
  for (const backdrop of ['#ffffff', '#2367de', null]) {
    for (const kind of [
      'solid',
      'empty',
      'dash',
      'filled',
      'only',
      'pattern',
      'ptn-only',
      'ptn-fill',
      'dash-ptn',
    ]) {
      const doc = createDocument(384, 288, backdrop)
      if (kind.includes('ptn') || kind === 'pattern') {
        applyOperation(doc, { op: 'rect', x: 0, y: 0, width: 8, height: 8, color: '#a89d1b' })
        applyOperation(doc, { op: 'rect', x: 0, y: 4, width: 6, height: 4, color: '#d75962' })
        applyOperation(doc, {
          op: 'pattern',
          action: 'define',
          selection: { x: 0, y: 0, width: 8, height: 8 },
          name: 'Ribbon',
        })
      }
      for (const [i, k] of levels.entries()) {
        const options = kind === 'ptn-fill' ? { patternId: '@last' } : { color: '#d829a8' }
        const paint =
          kind === 'pattern' || kind === 'ptn-only' || kind === 'dash-ptn'
            ? { strokePatternId: '@last' }
            : { strokeColor: '#0d9c83' }
        const id = applyOperation(doc, {
          op: 'shape',
          kind: 'rectangle',
          name: 'Layer ' + k,
          x: (i % 4) * 96 + 14.25,
          y: Math.floor(i / 4) * 96 + 13.5,
          width: 67.5,
          height: 69.25,
          radius: 17,
          ...options,
          ...paint,
          strokeWidth: kind === 'solid' ? 0 : 2,
          position: 'inside',
          fillEnabled: !['empty', 'only', 'ptn-only'].includes(kind),
          ...(['only', 'dash', 'dash-ptn'].includes(kind) ? { dashes: [4, 2] } : {}),
        })
        applyOperation(doc, { op: 'set', id, opacity: k / 255 })
      }
      yield [kind + '-' + (backdrop?.slice(1) || 'clear') + '.psd', doc]
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  if (process.argv.includes('--redraw')) {
    const target = join(root, 'rebuilt')
    mkdirSync(target)
    for (const { file } of JSON.parse(readFileSync(join(root, 'input', 'cases.json')))) {
      const doc = openDocument(readFileSync(join(root, 'returned', file)))
      applyOperation(doc, { op: 'rebuildComposite' })
      const bytes = saveDocument(doc)
      verifySaved(doc, bytes)
      writeFileSync(join(target, file), bytes, { flag: 'wx' })
    }
  } else {
    mkdirSync(root)
    const dir = join(root, 'input')
    mkdirSync(dir)
    const cases = []
    for (const [file, doc] of fadingOutlines()) {
      const bytes = saveDocument(doc)
      verifySaved(doc, bytes)
      writeFileSync(join(dir, file), bytes, { flag: 'wx' })
      cases.push({ file, width: doc.width, height: doc.height })
    }
    writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
  }
}
