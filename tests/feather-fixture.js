// node tests/feather-fixture.js <folder containing sources from photoshop-source.jsx>
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument as create, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { styleDocument, modifyWindow } from './region-style.js'

const dest = join(process.argv[2], 'display')
mkdirSync(dest)
const write = (name, b) => writeFileSync(join(dest, name), b, { flag: 'wx' })
const radii = [
  ...Array.from({ length: 201 }, (_, i) => i / 100),
  ...Array.from({ length: 300 }, (_, i) => (41 + i) / 20),
  ...Array.from({ length: 155 }, (_, i) => (171 + i) / 10),
]
const d = create(232, 900, '#000000', { depth: 32 })
for (const [i, r] of radii.entries()) {
  const id = edit(d, {
    op: 'rect',
    x: 0,
    y: 120 + i,
    width: 232,
    height: 1,
    color: '#ffffff',
    name: 'Radius ' + r,
  })
  edit(d, { op: 'mask', id, x: 116, y: 120 + i - 102, width: 116, height: 205 })
  if (r) edit(d, { op: 'maskOptions', id, feather: r })
}
write('coverage.psd', save(d))
for (const name of ['vectorsoft', 'dual-fx', 'fxsoftgroup', 'fx']) {
  for (const depth of [8, 16, 32]) {
    const bytes = styleDocument(name, depth, depth === 16)
    const { b } = await modifyWindow(
      bytes,
      name.includes('dual') ? 'real' : 'user',
      name.includes('fx') && !name.includes('dual') ? 245 : 66,
      133,
    )
    const file = name + '-' + depth + (depth === 16 ? '.psb' : '.psd')
    write('orig-' + file, bytes)
    write('mod-' + file, b)
  }
}
