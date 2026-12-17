import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  locate,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { makePattern, writePAT } from '../core/pattern-library.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { patternTargets, patternReduction } from '../core/pattern-resample.js'
import { reducedPattern } from '../core/pattern-sample.js'
import { migrationReport } from '../core/migration.js'

const reopen = (d, psb = false) => verifySaved(d, save(d, { psb }))
const smooth = (id, target, extra) => ({ op: 'pattern', action: 'smooth', id, target, ...extra })
const tile = () =>
  makePattern(
    3,
    2,
    Uint8Array.from([
      0, 0, 0, 255, 10, 15, 30, 255, 30, 45, 90, 255, 10, 0, 0, 255, 20, 15, 30, 255, 40, 45, 90, 255,
    ]),
    '布纹',
  )
function start(depth = 8) {
  const d = create(33, 34, '#6733ff', { depth })
  const pat = writePAT([tile()])
  edit(d, { op: 'pattern', action: 'import', bytes: pat })
  const id = edit(d, { op: 'patternLayer', patternId: '@last', scale: 0.81, x: -2, y: 4 })
  const original = d.activePattern
  return { d, id, pat, original }
}
test('legacy reduction averages across odd seams and retains the exact repeat at 1%', () => {
  const p = tile().pattern
  const a = reducedPattern(p, 1)
  assert.deepEqual([a.w, a.h, a.step], [3, 1, 2])
  assert.deepEqual([...a.data], [10, 8, 15, 255, 20, 23, 45, 255, 25, 30, 60, 255])
  const { d, id } = start()
  edit(d, { op: 'patternLayer', id, scale: 0.01 })
  const { steps, scale, width, height } = patternReduction(d, locate(d, id).l, { target: 'fill' })
  assert.deepEqual([steps, scale, width, height], [7, 1.28, 3, 1])
  edit(d, smooth(id, 'fill'))
  const fresh = reopen(d, true)
  assert.equal(locate(fresh, id).l.vectorFill.scale, 1.28)
})

test('legacy conversion changes a single indexed stroke and reuses that tile across edits and PSD / PSB saves', () => {
  let { d, id, original, pat } = start()
  const other = edit(d, { op: 'duplicate', id })
  for (const [kind, index] of [['patternOverlay'], ['stroke', 0], ['stroke', 1]])
    edit(d, { op: 'effect', id, kind, index, patternId: '@last', scale: 0.81, phaseX: 3, phaseY: 1 })
  d = reopen(d)
  const get = () => locate(d, id).l
  const targets = () => patternTargets(get()).map(({ paint }) => (paint.pattern || paint).id)
  edit(d, { op: 'select', kind: 'rectangle', x: 1, y: 2, width: 9, height: 4 })
  const selection = d.selection
  assert.equal(edit(d, smooth(id, 'stroke', { index: 1 })), id)
  const changed = get().effects.stroke[1].pattern
  assert.notEqual(changed.id, original)
  assert.equal(changed.scale, 1.62)
  assert.deepEqual(changed.phase, { x: 3, y: 1 })
  assert.equal(d.activePattern, original)
  assert.deepEqual(d.selection, selection)
  assert.deepEqual(targets(), [original, original, original, changed.id])
  d = reopen(d, true)
  edit(d, smooth(id, 'overlay'))
  assert.deepEqual(targets(), [original, changed.id, original, changed.id])
  d = reopen(d)
  edit(d, smooth(id, 'fill'))
  d = reopen(d, true)
  assert.deepEqual(targets(), [changed.id, changed.id, original, changed.id])
  assert.deepEqual(get().vectorFill.phase, { x: -2, y: 4 })
  assert.equal(locate(d, other).l.vectorFill.id, original)
  assert.equal(d.patterns.length, 2)
  assert.deepEqual(writePAT(documentPatterns(d).filter((e) => e.pattern.id === original)), pat)
})
for (const depth of [16, 32])
  test('a reduced foreign-depth fill creates just one ' + depth + ' bit variant', () => {
    let { d, id, original, pat } = start(depth)
    edit(d, smooth(id, 'fill'))
    d = reopen(d)
    const rows = documentPatterns(d)
    assert.equal(rows.length, 2)
    assert.equal(rows.find((r) => r.pattern.id !== original).depth, depth)
    assert.deepEqual(writePAT(rows.filter((e) => e.pattern.id === original)), pat)
  })
test('migration offers conversion only for potential legacy samples and failed changes leave the source intact', () => {
  let { d, id, original, pat } = start()
  const layer = locate(d, id).l
  const flagged = () => JSON.stringify(migrationReport(d)).includes('patternScale')
  assert.equal(flagged(), false)
  delete layer.vectorFill.angle
  assert.equal(flagged(), true)
  for (const scale of [0.5, 0.25, 1, 2]) {
    layer.vectorFill.scale = scale
    assert.equal(flagged(), false)
  }
  const change = smooth(id, 'fill')
  assert.throws(() => edit(d, change), /缩放/)
  layer.vectorFill.scale = 0.81
  layer.vectorFill.angle = 30
  assert.throws(() => edit(d, change), /角度/)
  delete layer.vectorFill.angle
  for (const fields of [
    { id: 999 },
    { index: 0 },
    { target: 'bad' },
    { target: 'stroke', index: -1 },
    { target: 'overlay' },
    { bytes: pat },
    { library: {} },
    { selection: {} },
    { name: 'conflict' },
  ])
    assert.throws(() => edit(d, { ...change, ...fields }))
  assert.deepEqual(patternTargets({ effects: { stroke: {} } }), [])
  layer.vectorFill.id = 'missing'
  assert.throws(() => edit(d, change), /原始图案/)
  layer.vectorFill.id = original
  assert.deepEqual(writePAT(documentPatterns(d)), pat)
  assert.equal(layer.vectorFill.scale, 0.81)
})
