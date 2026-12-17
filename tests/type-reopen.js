// Use Photoshop to author real oldTextAge records, then edit or attach a path.
// Run first with a fresh directory, and again after the first Photoshop pass.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument,
  openDocument,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { pagePathPoints } from '../core/type-path.js'
import { scanPSD } from '../core/preserve.js'

const root = process.argv[2]
const second = existsSync(join(root, 'adobe'))
const folder = join(root, second ? 'edited' : 'initial')
if (!second) mkdirSync(root)
mkdirSync(folder)
const path = { points: [0, 0, 44, -34, 87, -30, 126, 0, 126, 0, 173, 23, 216, 32, 264, 0] }
const plain = {
  op: 'text',
  x: 28,
  y: 76,
  size: 28,
  font: 'ArialMT',
  color: '#fff0d8',
  text: 'Text',
  name: 'TypeTarget',
}
const wave = { warp: 'arc', bend: 24 }
const cases = [
  { kind: 'point' },
  { kind: 'box', shape: { shape: 'box', boxWidth: 260, boxHeight: 87, y: 17 } },
  { kind: 'partial', other: {} },
  { kind: 'warp', shape: wave },
  { kind: 'curve', shape: { path }, other: wave },
  { kind: 'modern', other: { path } },
]
const manifest = []
const raw = (bytes, name) => {
  const layer = scanPSD(bytes).records.find((x) => x.name === name)
  const t = layer.blocks.find((x) => x.key === 'TySh')
  return Buffer.from(bytes.subarray(t.start, t.end))
}

for (const depth of [8, 16])
  for (const { kind, other, shape } of cases) {
    const stem = kind + '-' + depth
    if (!second) {
      const doc = createDocument(352, 236, '#102640', { depth })
      // Author the original four legacy local-only layouts intentionally.
      if (!['modern','curve'].includes(kind)) doc.localTextOnly = true
      if (other) edit(doc, { ...plain, name: 'Keep', text: 'Second', size: 22, y: 170, ...other })
      edit(doc, { ...plain, ...shape })
      const b = save(doc)
      verifySaved(doc, b)
      write(join(folder, stem + '.psd'), b, { flag: 'wx' })
      continue
    }
    const source = read(join(root, 'adobe', stem + '.psd'))
    for (const variant of kind === 'curve' ? ['edit', 'optical'] : ['edit', 'path', 'optical']) {
      const attach = variant === 'path'
      const optical = variant === 'optical'
      const d = openDocument(source)
      assert.deepEqual(Buffer.from(save(d)), source)
      const l = d.layers.find((x) => x.name === 'TypeTarget')
      assert.equal(l.text.text, 'Text P')
      const op = { op: 'editText', id: l.id, text: 'Text S' }
      if (attach) Object.assign(op, { path, warp: 'none', bend: 0 })
      if (optical) op.kernMode = 'optical'
      edit(d, op)
      const bytes = save(d)
      const next = verifySaved(d, bytes)
      const target = next.layers.find((x) => x.name === 'TypeTarget')
      const page = target.text.textPath?.data?.type === 2 ? pagePathPoints(target.text) : null
      assert.equal(!!page, attach || kind === 'curve')
      if (optical) assert.equal(target.text.style.kernMode, 'optical')
      if (page || optical) assert.ok(!target.legacyType)
      else assert.equal(target.legacyType, l.legacyType)
      if (other) assert.deepEqual(raw(bytes, 'Keep'), raw(source, 'Keep'))
      const file = stem + '-' + variant + '.psd'
      write(join(folder, file), bytes, { flag: 'wx' })
      manifest.push({
        file,
        depth,
        stem,
        legacy: !!l.legacyType,
        attach,
        optical,
        page,
        points: page ? path.points : null,
        other: !!other,
      })
    }
  }
if (second) write(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
console.log(second ? 'Edited ' + manifest.length : 'Created ' + cases.length * 2)
