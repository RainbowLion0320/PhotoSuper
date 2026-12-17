// Write a controlled PhotoSuper source. After Photoshop rewrites it,
// load the Adobe descriptors and change one field without rasterizing.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument, openDocument, applyOperation, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const root = process.argv[2]
if (!root) throw Error('Pass a new output directory, or the directory containing the Photoshop source.')
const next = existsSync(join(root, 'source'))
const to = join(root, next ? 'edited' : 'input')
if (!next) mkdirSync(root)
mkdirSync(to)
const cases = []
function pair(
  name,
  effects,
  change,
  { depth = 8, opacity = 1, paint = '#808080', bg = '#808080', feather = false } = {},
) {
  const file = name + '.psd'
  const doc = next
    ? openDocument(readFileSync(join(root, 'source', file)))
    : createDocument(256, 256, bg, { depth })
  const id = next
    ? flatten(doc.layers).find((l) => l.effects && !l.hidden)?.id
    : applyOperation(doc, { op: 'rect', x: 48, y: 48, width: 160, height: 160, color: paint })
  assert.ok(id, file)
  const l = flatten(doc.layers).find((layer) => layer.id === id)
  if (!next && feather) {
    const ctx = l.canvas.getContext('2d'),
      img = ctx.getImageData(0, 0, 160, 160)
    for (let y = 0, j = 3; y < 160; y++)
      for (let x = 0; x < 160; x++, j += 4) {
        const t = Math.min(x, y, 159 - x, 159 - y)
        img.data[j] = Math.min(255, 1 + t * 18)
      }
    ctx.putImageData(img, 0, 0)
  }
  if (!next) l.opacity = opacity
  else assert.equal(doc.depth, depth, file)
  for (const fx of next ? [change] : effects) applyOperation(doc, { op: 'effect', id, ...fx })
  const bytes = saveDocument(doc)
  const saved = verifySaved(doc, bytes)
  const fx = flatten(saved.layers).find((layer) => layer.id === id)?.effects
  assert.ok(fx, file)
  const original = effects.find((e) => e.kind === change.kind)
  const configured = next ? { ...original, ...change } : original
  const expected = { file, depth, kind: change.kind, size: configured.size }
  if (change.kind === 'bevel') {
    Object.assign(expected, { strength: configured.strength, bevelStyle: configured.bevelStyle })
    assert.ok(Math.abs(fx.bevel.strength - expected.strength) < 1e-5, file)
  } else {
    expected.overprint = !!configured.overprint
    assert.equal(fx.stroke[0].size.value, expected.size, file)
  }
  cases.push(expected)
  writeFileSync(join(to, file), bytes, { flag: 'wx' })
}
const bevel = {
  kind: 'bevel',
  bevelStyle: 'inner bevel',
  technique: 'smooth',
  size: 24,
  strength: 1,
  highlightColor: '#ffffff',
  shadowColor: '#000000',
  highlightBlendMode: 'normal',
  shadowBlendMode: 'normal',
  highlightOpacity: 1,
  shadowOpacity: 1,
  useGlobalLight: false,
  angle: 0,
  altitude: 30,
}
for (const strength of [0.01, 0.1, 0.25, 0.5, 0.75, 1, 2, 8]) {
  pair('strength-' + strength * 100, [{ ...bevel, strength }], {
    kind: 'bevel',
    strength: strength === 0.25 ? 0.5 : 0.25,
  })
}
for (const [name, bevelStyle] of [
  ['outer', 'outer bevel'],
  ['pillow', 'pillow emboss'],
  ['double', 'emboss'],
]) {
  pair(name, [{ ...bevel, bevelStyle, size: 13, strength: 0.3 }], { kind: 'bevel', size: 18 })
}
for (const altitude of [1, 30, 45, 75, 84, 85, 86, 90]) {
  pair('altitude-' + altitude, [{ ...bevel, size: 64, altitude }], {
    kind: 'bevel',
    altitude: altitude === 85 ? 86 : 85,
  })
}
for (const technique of ['smooth', 'chisel hard', 'chisel soft']) {
  const name = technique.replace(' ', '-')
  pair(name, [{ ...bevel, technique }], { kind: 'bevel', soften: 5 })
  pair(name + '-16', [{ ...bevel, technique, size: 8 }], { kind: 'bevel', size: 24 }, { depth: 16 })
}
pair(
  'burn',
  [
    {
      ...bevel,
      size: 80,
      angle: 120,
      highlightBlendMode: 'linear dodge',
      shadowBlendMode: 'linear burn',
      highlightOpacity: 0.15,
      shadowOpacity: 0.7,
      highlightColor: '#fbfa89',
      shadowColor: '#f4d215',
    },
  ],
  { kind: 'bevel', angle: 63 },
  { paint: '#f9ed34', bg: '#ffffff' },
)
const red = { paint: '#ff0000', bg: '#ffffff' }
for (const position of ['outside', 'center', 'inside']) {
  const s = { kind: 'stroke', position, color: '#0000ff', opacity: 0.5, size: 8, overprint: false }
  const shadow = {
    kind: 'dropShadow',
    color: '#000000',
    distance: 20,
    angle: 180,
    useGlobalLight: false,
    size: 0,
    opacity: 1,
    blendMode: 'normal',
  }
  pair('shadow-' + position, [shadow, s], { kind: 'stroke', size: 12, overprint: true }, red)
  pair(
    'group-' + position,
    [shadow, { ...s, overprint: true }],
    { kind: 'stroke', size: 4, overprint: false },
    { ...red, opacity: 0.5 },
  )
  pair(
    'multiply-' + position,
    [
      { ...s, blendMode: 'multiply', color: '#80ff80', opacity: 1 },
      { ...s, index: 1, size: 18, color: '#ff6600', opacity: 1 },
    ],
    { kind: 'stroke', size: 6, overprint: true },
    red,
  )
  pair('soft-' + position, [{ ...s, opacity: 1 }], { kind: 'stroke', size: 3 }, { ...red, feather: true })
  const gradient = { name: 'Gray', stops: [{ color: '#000000' }, { color: '#ffffff' }] }
  pair(
    'gradient-' + position,
    [{ kind: 'stroke', position, size: 5, gradient, angle: 90, style: 'linear' }],
    { kind: 'stroke', size: 13 },
    { ...red, feather: true },
  )
}
writeFileSync(join(to, 'cases.json'), JSON.stringify(cases, null, 2) + '\n', { flag: 'wx' })
console.log(to, cases.length)
