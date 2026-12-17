import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { stack } from './align-fixture.js'
import {
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
  surface,
} from '../core/document.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { stackClasses } from '../core/atn-dictionary.js'
import { verifySaved } from '../core/audit.js'
import { stackRecipe } from '../core/stack-resource.js'

const root = process.argv[2]
if (!root) throw Error('Provide a separate output directory')
const codes = Object.keys(stackClasses)
const sets = [
  ['RGB', 8],
  ['RGB', 16],
  ['RGB', 32],
  ['Grayscale', 8],
  ['Grayscale', 16],
  ['Grayscale', 32],
  ['CMYK', 8],
  ['CMYK', 16],
  ['Lab', 8],
  ['Lab', 16],
]
const digest = (buffer) => createHash('sha256').update(buffer).digest('hex')
function makeInput(mode, depth) {
  const width = 128,
    height = 72
  const samples = Array.from({ length: 8 }, (_, j) => {
    const ctx = surface(width, height).getContext('2d')
    const image = ctx.createImageData(width, height)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const p = 4 * (y * width + x)
        const n = x < 8 || x >= 120 ? 8 : Math.floor(x / 12) % 9
        const a = j >= n ? 0 : y < 48 ? 255 : y < 60 ? (j + 1) * 23 : 1 + ((x * 47 + j * 29 + y * 13) % 253)
        const values = [
          (x * 73 + 29 * y + 17 * j + 11 * j * j) % 256,
          (x * 13 + (j % 4) * 43 + y * 19) % 256,
          y < 8 ? x : y < 24 ? (j % 2) * 190 : ((j + 1) * y + 7 * x + j * j * j) % 256,
        ]
        image.data.set([...values, a], p)
      }
    ctx.putImageData(image, 0, 0)
    return ctx.canvas
  })
  const doc = stack(
    samples,
    false,
    samples.map((_, i) => 'Sample ' + (i + 1)),
  )
  if (depth !== 8 || mode !== 'RGB') edit(doc, { op: 'convertMode', mode, depth })
  return doc
}
const out = (dir, name) => join(root, dir, name + '.psd')
function write(dir, name, doc) {
  const data = save(doc)
  const fresh = verifySaved(doc, data)
  writeFileSync(out(dir, name), data, { flag: 'wx' })
  return fresh
}
function read(name) {
  const data = readFileSync(out('source', name))
  const doc = open(data)
  assert.ok(Buffer.from(save(doc)).equals(data), name + ' changed on open')
  return doc
}
function check(doc, modes, hash) {
  assert.equal(doc.assets.length, 1)
  const f = doc.assets[0]
  if (hash) assert.equal(digest(f.data), hash)
  assert.equal(stackRecipe(f.data), undefined)
  assert.deepEqual(
    doc.layers.map((l) => l.placedLayer.stackMode),
    modes.map((code) => stackClasses[code]),
  )
  assert.ok(doc.layers.every((l) => l.placedLayer.id === f.id))
  const child = open(f.data)
  assert.equal(child.layers.length, 8)
  return digest(f.data)
}
if (!existsSync(join(root, 'source'))) {
  const seed = join(root, 'seed')
  mkdirSync(seed, { recursive: true })
  for (const [mode, depth] of sets) write('seed', mode + depth, makeInput(mode, depth))
  writeFileSync(join(seed, 'cases.json'), JSON.stringify(sets))
  console.log('Generated ' + sets.length + ' layered seed files')
} else {
  mkdirSync(join(root, 'input'))
  const cases = []
  for (const [mode, depth] of sets) {
    const base = mode + depth + '-'
    for (const [j, code] of [...codes, 'none'].entries()) {
      const from = j === 0 ? 'none' : codes[j - 1]
      const doc = read(base + from)
      const hash = check(doc, [from])
      const result = {}
      edit(
        doc,
        { op: 'stackMode', mode: stackClasses[code] || 'none', id: doc.layers[0].id, scope: 'instance' },
        result,
      )
      const fresh = write('input', base + code, doc)
      check(fresh, [code], hash)
      cases.push({ name: base + code, from, hash, codes: [code] })
    }
  }
  const doc = read('shared')
  check(doc, ['avrg', 'maxx'])
  const l = doc.layers[1]
  edit(doc, { op: 'stackMode', mode: 'median', scope: 'instance', id: l.id })
  const { doc: child, file } = await openContents(doc, l)
  edit(child, { op: 'set', id: child.layers.at(-1).id, name: 'Edited', visible: false })
  edit(doc, updateContents(l.id, child, file))
  const fresh = write('input', 'shared', doc)
  const hash = check(fresh, ['avrg', 'medn'])
  cases.push({ name: 'shared', codes: ['avrg', 'medn'], hash })
  writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases, null, 2))
  console.log('Generated ' + cases.length + ' native round-trips')
}
