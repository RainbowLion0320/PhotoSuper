// Synthetic, colored vector strokes at the low end of the alpha range.
// Generate with node tests/vector-colors.js <fresh-directory>, then use
// photoshop-reopen.jsx and check-vector-colors.py on that directory.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyOperation, createDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const opacity = [0.00032, 0.003, 0.019, 0.035, 0.25, 0.5, 0.68, 0.9, 0.998, 1]
export function opacityChart(depth = 8, spread = false) {
  const doc = createDocument(spread ? 570 : 114, spread ? 368 : 92, '#7045bf', { depth })
  let cell = 0
  for (const strength of opacity) {
    for (const fillEnabled of [false, true]) {
      applyOperation(doc, {
        op: 'shape',
        kind: 'rectangle',
        x: 10.271 + (spread ? (cell % 5) * 114 : 0),
        y: 12.5 + (spread ? Math.floor(cell / 5) * 92 : 0),
        width: 86.75,
        height: 68.125,
        radius: 17,
        strokeWidth: 4,
        strokeColor: '#542795',
        strokeOpacity: strength,
        fillEnabled,
        color: '#d96018',
        position: 'inside',
        name: 'op' + strength + (fillEnabled ? '-f' : '-n'),
      })
      cell++
    }
  }
  return doc
}

export function cornerChart(kind) {
  const doc = createDocument(140, 121, '#ffffff')
  const frame = { strokeWidth: 3, strokeColor: '#542795' }
  for (const [name, stroke] of [
    ['plain', { strokeWidth: 0 }],
    ['frame', frame],
    ['dash', { ...frame, dashes: [13, 6] }],
    ['fade', { ...frame, strokeOpacity: 0.035 }],
    ['only', { ...frame, strokeOpacity: 0.035, fillEnabled: false }],
  ]) {
    applyOperation(doc, {
      op: 'shape',
      kind,
      x: 21.123,
      y: 23.234,
      width: kind === 'ellipse' ? 89 : 94,
      height: 71.376,
      ...(kind === 'rectangle' ? { radius: 12 } : kind === 'polygon' ? { sides: 8 } : {}),
      color: '#d96018',
      position: 'inside',
      name,
      ...stroke,
    })
  }
  return doc
}

export function outlineChart(position, kind) {
  const doc = createDocument(605, 412, '#416395')
  let index = 0
  for (const strokeWidth of [0.25, 1, 3, 6]) {
    for (const strokeOpacity of [0.035, 0.36, 0.5, 0.8, 1]) {
      applyOperation(doc, {
        op: 'shape', kind,
        x: 15.125 + (index % 5) * 121, y: 18.15 + Math.floor(index / 5) * 103,
        width: 86.75, height: 67.9,
        ...(kind === 'rectangle' ? { radius: 13 } : {}),
        color: '#e7a522', position, strokeColor: '#009969', strokeWidth, strokeOpacity,
        name: position + strokeWidth + '-' + strokeOpacity,
      })
      index++
    }
  }
  return doc
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2]
  mkdirSync(base)
  const dir = join(base, 'input')
  mkdirSync(dir)
  const names = []
  function add(name, doc) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, name + '.psd'), bytes)
    names.push(name)
  }
  add('stroke8', opacityChart())
  for (const depth of [8, 16, 32]) add('sheet' + depth, opacityChart(depth, true))
  for (const kind of ['ellipse', 'rectangle', 'polygon']) add(kind, cornerChart(kind))
  for (const side of ['inside', 'center', 'outside'])
    for (const kind of ['ellipse', 'rectangle']) add(side + '-' + kind, outlineChart(side, kind))
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(names))
  console.log(names.length + ' colored vector fixtures')
}
