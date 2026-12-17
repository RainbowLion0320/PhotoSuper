// Synthetic phfl tests. Optional press profiles remain local to the test folder.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { applyOperation as edit, saveDocument as save, openDocument as open } from '../core/document.js'
import { readSettings } from '../core/adjustment-edit.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { toneRamp } from './tone-samples.js'
import { rampDocument } from './adjustment-ramp.js'

const kind = 'photo filter'
const [, , root = 'output/photo-filter', ...files] = process.argv
const second = files[0] === '--edit'
const folder = second ? join(root, 'edited') : root
const path = join(folder, 'input')
mkdir(folder)
mkdir(path)
const rows = []
const series = [
  ['#ec8a00', 0.47, false],
  ['#0000ff', 1, true],
  ['#6af78c', 0.21, true],
  ['#663489', 0.88, false],
  ['#000000', 0.5, false],
  [null, 0.6, true],
]
const settings = (d) => readSettings(d.layers[1].adjustment, d.mode, d)
const sha = (b) => (b ? createHash('sha256').update(b).digest('hex') : null)
function saveCase(d, profile, i) {
  const { mode, depth } = d
  const psb = i === 1 || i === 4
  const file =
    (psb ? 'edge-' : '') +
    ['photo', profile, mode.toLowerCase() + depth, i].join('-') +
    (psb ? '.psb' : '.psd')
  let bytes = save(d, { psb })
  if (depth === 16) bytes = photoshopCopy16(bytes).bytes
  verifySaved(d, bytes)
  const again = open(bytes)
  const target = settings(d)
  assert.deepEqual(settings(again), target, file)
  assert.equal(sha(again.profile?.bytes), sha(d.profile?.bytes))
  const a = again.layers[1].adjustment
  assert.ok(a.color.l != null)
  write(join(path, file), bytes, { flag: 'wx' })
  rows.push({
    file,
    mode,
    depth,
    profile,
    profileHash: sha(d.profile?.bytes),
    second,
    i,
    ...target,
    lab: [
      Math.round(10000 * a.color.l),
      ...[a.color.a, a.color.b].map((v) => Math.round(v * (v < 0 ? 12800 : 12700))),
    ],
  })
}
function generate(mode, depth, profile = 'none', profileData) {
  const d = depth === 32 ? rampDocument(mode, depth) : toneRamp(mode, depth)
  if (profile !== 'none')
    edit(d, { op: 'colorProfile', action: 'assign', ...(profileData ? { profileData } : { profile }) })
  else if (d.profile) edit(d, { op: 'colorProfile', action: 'discard' })
  assert.equal(!!d.profile, profile !== 'none')
  const base = save(d)
  for (const [i, [color, density, preserveLuminosity]] of series.entries()) {
    const doc = open(base)
    edit(doc, {
      op: 'adjustment',
      kind,
      settings: { ...(color ? { color } : {}), density, preserveLuminosity },
    })
    if (color === null) doc.layers[1].adjustment.color = { l: 0.7, a: -0.8, b: -0.5 }
    else assert.equal(settings(doc).color, color)
    saveCase(doc, profile, i)
  }
}
if (second) {
  for (const r of JSON.parse(read(join(root, 'input', 'cases.json')))) {
    const d = open(read(join(root, 'returned', r.file.replace(/\.psb$/, '.psd'))))
    const layer = d.layers[1]
    const original = layer.adjustment.color
    const s = settings(d)
    assert.equal(s.color, r.color, r.file)
    s.density = [0.84, 0.73, 0.61, 0.28, 0.33, 0.53][r.i]
    s.preserveLuminosity = !s.preserveLuminosity
    if (r.i === 2) s.color = '#144ee7'
    edit(d, { op: 'editAdjustment', id: layer.id, kind, settings: s })
    if (r.i !== 2) assert.deepEqual(layer.adjustment.color, original, r.file)
    assert.deepEqual(settings(d), s, r.file)
    saveCase(d, r.profile, r.i)
  }
} else {
  for (const depth of [8, 16, 32]) {
    for (const p of ['none', 'srgb', 'adobe-rgb', 'display-p3', 'prophoto-rgb', 'rec709', 'linear-srgb'])
      generate('RGB', depth, p)
    if (depth === 32) continue
    generate('Lab', depth)
    for (const [i, f] of files.entries()) generate('CMYK', depth, 'press' + (i + 1), read(f))
  }
}
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' photo filters')
