// Unrotated, reduced pattern fills, overlays and strokes at native depths.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { makePattern, writePAT } from '../core/pattern-library.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { patternTargets } from '../core/pattern-resample.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import {
  createDocument as create,
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
} from '../core/document.js'
const [, , root = 'output/pattern-resample', action] = process.argv
const second = action === '--edit',
  folder = second ? join(root, 'edited') : root,
  path = join(folder, 'input')
mkdir(folder)
mkdir(path)
const cases = []
const scales = [0.81, 0.67, 0.33, 0.18, 0.09, 0.98]
function preset(depth, i) {
  const w = i % 2 ? 25 : 64,
    h = i % 3 ? 26 : 64
  const Type = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array
  const px = new Type(w * h * 4),
    max = depth === 32 ? 1 : depth === 16 ? 32768 : 255
  for (let j = 0; j < px.length; j++) {
    const value = ((j * 937 + Math.floor(j / 15) * 371) % 1069) / 1069
    px[j] = j % 4 === 3 ? max : depth === 32 ? value * 1.5 - 0.15 : Math.round(max * value)
  }
  return makePattern(
    w,
    h,
    px,
    'Woven ' + depth + ' ' + i,
    'cc77596a-8281-417c-a387-000000000' + depth.toString().padStart(2, '0') + i,
  )
}
const look = (d, id, target) =>
  patternTargets(d.layers.find((l) => l.id === id)).find((t) => t.target === target).paint
function store(d, row) {
  const bytes = save(d, { psb: row.file.endsWith('.psb') })
  const out = d.depth === 16 ? photoshopCopy16(bytes).bytes : bytes
  verifySaved(d, out)
  const fresh = open(out),
    v = look(fresh, row.id, row.target)
  assert.equal(v.scale, row.scale)
  assert.equal((v.pattern || v).id, row.variant)
  write(join(path, row.file), out, { flag: 'wx' })
  cases.push({ ...row, second })
}
function generate(target, i, depth) {
  const standalone = i === 5
  let d = create(153, 129, '#808080', { depth })
  const src = preset(depth, i),
    scale = scales[i]
  const original = src.pattern.id
  edit(d, { op: 'pattern', action: 'import', bytes: writePAT([src]) })
  const options = { patternId: original, scale }
  if (!standalone) edit(d, { op: 'patternLayer', ...options, name: 'Sibling', x: 1, y: 4 })
  let id
  if (target === 'fill') id = edit(d, { op: 'patternLayer', ...options, x: 5, y: -2, name: 'Target' })
  else {
    id = edit(d, { op: 'duplicate', id: 1, name: 'Target' })
    if (!standalone) edit(d, { op: 'raise', id })
    const shared = {
      op: 'effect',
      id,
      ...options,
      opacity: 1,
      blendMode: 'normal',
      phaseX: 5,
      phaseY: -2,
      align: true,
    }
    if (target === 'stroke') edit(d, { ...shared, kind: 'stroke', size: 26, position: 'inside' })
    else edit(d, { ...shared, kind: 'patternOverlay' })
  }
  if (target === 'overlay' && i === 0) delete d.layers.at(-1).effects.patternOverlay.angle
  const base = save(d)
  d = open(base)
  assert.equal(d.layers.at(-1).id, id)
  const result = edit(d, { op: 'pattern', action: 'smooth', id, target })
  assert.equal(result, id)
  const v = look(d, id, target)
  const variant = (v.pattern || v).id
  assert.notEqual(variant, original)
  assert.equal(d.patterns.length, 2)
  assert.equal(v.scale, (Math.round(100 * scale) * 2 ** Math.ceil(Math.log2(1 / scale))) / 100)
  const psb = i % 3 === 2
  const file = (psb ? 'edge-' : '') + 'woven-' + depth + '-' + target + '-' + i + (psb ? '.psb' : '.psd')
  store(d, { file, depth, i, target, id, standalone, original, variant, scale: v.scale })
  if (!second && i === 0 && depth === 8 && target === 'overlay') {
    // A legacy file pairs a full-resolution tile with the older reduced preview.
    const merged = read(join(path, file))
    const a = scanPSD(base),
      b = scanPSD(merged)
    assert.equal(a.channels, b.channels)
    write(
      join(root, 'legacy.psd'),
      Buffer.concat([base.subarray(0, a.composite), merged.subarray(b.composite)]),
      { flag: 'wx' },
    )
  }
}
if (second) {
  for (const row of JSON.parse(read(join(root, 'input/cases.json')))) {
    const d = open(read(join(root, 'returned', row.file.replace(/\.psb$/, '.psd'))))
    const id = d.layers.at(-1).id
    const v = look(d, id, row.target)
    const variant = (v.pattern || v).id
    assert.equal(variant, row.variant, row.file)
    const scale = 1.75
    if (row.target === 'fill') edit(d, { op: 'patternLayer', id, scale })
    else edit(d, { op: 'effect', id, kind: row.target === 'overlay' ? 'patternOverlay' : 'stroke', scale })
    assert.ok(documentPatterns(d).some((e) => e.pattern.id === variant))
    store(d, { ...row, id, scale })
  }
} else
  for (const depth of [8, 16, 32])
    for (const kind of ['overlay', 'fill', 'stroke'])
      for (let i = 0; i < scales.length; i++) generate(kind, i, depth)
write(join(path, 'cases.json'), JSON.stringify(cases), { flag: 'wx' })
console.log(cases.length + ' independently editable pattern copies')
