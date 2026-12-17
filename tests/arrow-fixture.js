import '../cli/engine.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
const root = join(process.argv[2], 'input') + '/'
mkdir(process.argv[2])
mkdir(root)
const cases = []

for (let depth of [8, 16, 32]) {
  for (let [index, options] of Object.entries([
    {
      x: 38,
      y: 28,
      x2: 252,
      y2: 28,
      lineWeight: 5,
      arrowWidth: 25,
      arrowLength: 38,
      arrowConcavity: 20,
      arrowStart: true,
      arrowEnd: true,
    },
    {
      x: 129,
      y: 151,
      x2: 129,
      y2: 28,
      lineWeight: 7,
      arrowWidth: 32,
      arrowLength: 42,
      arrowConcavity: -30,
      arrowEnd: true,
    },
    {
      x: 213,
      y: 40,
      x2: 55,
      y2: 143,
      lineWeight: 12,
      arrowWidth: 56,
      arrowLength: 53,
      arrowConcavity: 45,
      arrowStart: true,
      strokeWidth: 2,
      strokeColor: '#000000',
      position: 'center',
    },
    {
      x: 41,
      y: 33,
      x2: 41,
      y2: 158,
      lineWeight: 3,
      arrowWidth: 30,
      arrowLength: 27,
      arrowConcavity: 5,
      arrowStart: false,
      arrowEnd: false,
    },
    {
      x: 57,
      y: 44,
      x2: 213,
      y2: 151,
      lineWeight: 4,
      arrowWidth: 15,
      arrowLength: 32,
      arrowConcavity: 0,
      arrowStart: true,
      arrowEnd: true,
    },
    {
      x: 41,
      y: 33,
      x2: 221,
      y2: 33,
      lineWeight: 5,
      arrowWidth: 25,
      arrowLength: 38,
      arrowConcavity: 20,
      arrowStart: true,
      arrowEnd: true,
      strokeWidth: 1,
      strokeColor: '#140542',
      position: 'center',
      dashes: [9, 5],
    },
    {
      x: 72,
      y: 92,
      x2: 211,
      y2: 92,
      lineWeight: 6,
      arrowWidth: 22,
      arrowLength: 37,
      arrowStart: true,
      arrowEnd: true,
      arrowConcavity: 28,
    },
  ])) {
    let d = create(320, 192, '#e3e7f3', { depth })
    const id = edit(d, { op: 'shape', name: 'LineControl', kind: 'line', color: '#1144cd', ...options })
    d = verifySaved(d, save(d))
    if (index === '6') {
      edit(d, { op: 'editShape', id, x: 90, arrowStart: false, arrowConcavity: -18 })
      edit(d, { op: 'editShape', id, matrix: [0, 1, -1, 0, 218, -32] })
      d = verifySaved(d, save(d))
      edit(d, { op: 'editShape', id, arrowConcavity: -18 })
      Object.assign(options, { x: 126, y: 58, x2: 126, y2: 179, arrowStart: false, arrowConcavity: -18 })
    }
    edit(d, { op: 'path', action: 'save', id, name: 'SaveLine' })
    const name = 'line-' + index + '-' + depth + '.psd'
    const bytes = save(d)
    verifySaved(d, bytes)
    write(root + name, bytes)
    cases.push({ name, depth, ...options })
  }
}

write(root + 'cases.json', JSON.stringify(cases))
