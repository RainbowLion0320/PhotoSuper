import '../cli/engine.js'
import {
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function testLine(depth, psb, legacy = false, n = 1) {
  const d = create(320, 192, '#8f91ba', { depth, psb })
  for (let i = 0; i < n; i++) {
    const id = edit(d, {
      op: 'shape',
      kind: 'line',
      name: 'Line ' + i,
      x: 38 + i,
      y: 28 + i,
      x2: 230 - i,
      y2: 139 + i,
      strokeWidth: 4 + i,
      color: '#fa6633',
    })
    const l = d.layers.at(-1)
    if (legacy) {
      const r = l.vectorOrigination.keyDescriptorList[0]
      delete r.keyOriginLineArrowStart
      if (!i) delete r.keyOriginLineArrowEnd
    }
    edit(d, { op: 'path', action: 'save', id, name: 'Line path ' + i })
  }
  return save(d)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(folder)
  const cases = []
  for (const depth of [8, 16, 32])
    for (const psb of [false, true])
      for (const old of [false, true]) {
        const file = 'edge-line-' + depth + (old ? '-old' : '-new') + (psb ? '-large.psb' : '.psd')
        const d = open(testLine(depth, psb, old, 2))
        const b = save(d, { repairPaths: true })
        if (verifySaved(d, b).lineOriginGaps) throw Error(file)
        write(join(folder, file), b)
        cases.push(file)
      }
  write(join(folder, 'cases.json'), JSON.stringify(cases))
}
