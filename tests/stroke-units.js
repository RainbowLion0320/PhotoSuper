import '../cli/engine.js'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { shapePixels } from '../core/shape-paint.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Each band contains three pairs of equivalent patterns, plus four controls.
// Keep them separate even for outside strokes at the highest resolution.
const root = process.argv[2]
mkdirSync(root)
for (const dir of ['input', 'rebuilt']) mkdirSync(join(root, dir))
const cases = []
for (const ppi of [72, 144, 300])
  for (const position of ['inside', 'center', 'outside']) {
    const file = position + '-' + ppi + '.psd'
    const d = createDocument(360, 5 * 10 * 96, null, { resolution: ppi })
    let row = 0
    for (const [w, kind] of [
      [1.5, 'Pixels'],
      [3, 'Pixels'],
      [4.38, 'Points'],
      [3, 'Points'],
      [6, 'Pixels'],
    ]) {
      const factor = ppi / 72,
        width = w * (kind === 'Pixels' ? 1 : factor)
      for (const [units, f, of = 'Pixels', offset = 0] of [
        ['None', 1],
        ['Pixels', width],
        ['Pixels', 1],
        ['Points', 1],
        ['None', 1, 'None', 2],
        ['Pixels', width, 'Pixels', 2 * width],
        ['Pixels', width, 'Pixels', 2],
        ['None', 1, 'Points', 2],
        ['Pixels', width, 'Pixels', 2 * factor],
        ['Pixels', w],
      ]) {
        const y = 96 * row
        applyOperation(d, {
          op: 'shape',
          name: 'Row ' + row++,
          kind: 'rectangle',
          x: 33,
          y: y + 26,
          width: 294,
          height: 44,
          fillEnabled: false,
          strokeWidth: width,
          position,
          strokeColor: '#f7231a',
          dashes: [4 * f, 2 * f],
          dashUnit: units === 'None' ? 'width' : 'pixels',
          dashOffset: offset,
        })
        const l = d.layers.at(-1)
        Object.assign(l.vectorStroke, {
          lineWidth: { units: kind, value: w },
          lineDashSet: [
            { value: 4 * f, units },
            { value: 2 * f, units },
          ],
          lineDashOffset: { units: of, value: offset },
        })
        Object.assign(l, shapePixels(d, l))
      }
    }
    const data = saveDocument(d)
    const next = verifySaved(d, data)
    writeFileSync(join(root, 'input', file), data)
    for (const l of next.layers) if (l.vectorFill) Object.assign(l, shapePixels(next, l))
    applyOperation(next, { op: 'rebuildComposite' })
    const rebuilt = saveDocument(next)
    verifySaved(next, rebuilt)
    writeFileSync(join(root, 'rebuilt', file), rebuilt)
    cases.push({ file, ppi, position })
  }
writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
