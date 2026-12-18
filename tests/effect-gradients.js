// Generate independent editable effect ramps for tests/photoshop-reopen.jsx.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export function* effectGradients() {
  const stops = [{ color: '#000000' }, { color: '#ffffff' }]
  for (const style of ['linear', 'angle', 'diamond', 'radial', 'reflected']) {
    for (const reverse of [false, true]) {
      const doc = createDocument(447, 555, '#ffffff')
      const id = applyOperation(doc, {
        op: 'rect', x: 10, y: 10, width: 427, height: 535, color: '#811552',
      })
      applyOperation(doc, {
        op: 'effect', kind: 'gradientOverlay', id, style, reverse, method: 'smooth',
        angle: -39, gradient: { stops }, scale: 1, opacity: 1, align: true, dither: false,
      })
      yield [style + (reverse ? '-reverse' : '') + '.psd', doc]
    }
  }
  // The odd axes exercise both ends of the normalized divisor.
  for (const radius of [54, 777, 2073, 4096, 4201]) {
    const doc = createDocument(40, 2 * radius + 12, '#ffffff')
    const id = applyOperation(doc, {
      op: 'rect', x: 10, y: 10, width: 20, height: 2 * radius - 8, color: '#111122',
    })
    applyOperation(doc, {
      op: 'effect', id, kind: 'stroke', position: 'outside', size: 4, opacity: 1, overprint: false,
      method: 'smooth', gradient: { stops }, style: 'reflected', angle: 90, scale: 1, align: true,
    })
    yield ['frame-' + radius + '.psd', doc]
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of effectGradients()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, width: doc.width, height: doc.height })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
