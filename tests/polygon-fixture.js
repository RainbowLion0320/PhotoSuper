import '../cli/engine.js'
import {
  createDocument as create, saveDocument as save, openDocument as open, applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function polygonFile(depth, psb, missing = 0) {
  const d = create(272, 180, '#193254', { depth, psb })
  for (const [index, kind] of ['polygon', 'star'].entries()) {
    const id = edit(d, {
      op: 'shape', kind, name: kind, x: 20.25 + 114 * index, y: 39.375,
      width: 96.5, height: 86.25, sides: index ? 5 : 7,
      ...(index ? { ratio: 0.45 } : {}),
      color: '#d96018', strokeWidth: 2, strokeColor: '#542795', position: 'inside',
    })
    const entry = d.layers.at(-1).vectorOrigination.keyDescriptorList[0]
    if (missing & 1) delete entry.keyOriginBoxCorners
    if (missing & 2) delete entry.keyOriginPolyPixelHSF
    edit(d, { op: 'path', action: 'save', id, name: kind + ' outline' })
  }
  return save(d)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const files = []
  for (const depth of [8, 16, 32]) {
    for (const psb of [false, true]) {
      for (const missing of [0, 1, 2, 3]) {
        const file = 'edge-polygon-' + depth + '-' + missing + (psb ? '-large.psb' : '.psd')
        const doc = open(polygonFile(depth, psb, missing))
        if ((doc.polygonOriginGaps || 0) !== (missing ? 4 : 0)) throw Error('Missed shape ' + file)
        const bytes = save(doc, { repairPaths: true })
        if (verifySaved(doc, bytes).polygonOriginGaps) throw Error('Not repaired ' + file)
        writeFileSync(join(dir, file), bytes)
        files.push(file)
      }
    }
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(files))
  console.log(files.length + ' polygon, star and saved path fixtures')
}
