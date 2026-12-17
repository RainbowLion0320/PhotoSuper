import assert from 'node:assert/strict'
import test from 'node:test'
import { legacyTile } from './pattern-preview.js'
import {
  openDocument as open, saveDocument as save, renderDocument, snapshot, inspectDocument,
  applyOperation as edit, locate,
} from '../core/document.js'
import { detectPatternSampling } from '../core/pattern-preview.js'
import { migrationReport } from '../core/migration.js'
import { compareCanvases } from '../core/difference.js'
import { verifySaved } from '../core/audit.js'

const diff = (d) => compareCanvases(d.composite, renderDocument({ ...d, recompose: true }))
const warned = (d) => inspectDocument(d).compatibility.warnings.some((s) => s.includes('旧版取样'))

for (const target of ['overlay', 'fill']) {
  test('legacy ' + target + ' uses observed sampling on a fresh draw without rewriting the original tile', () => {
    for (const percent of [81, 67, 33, 18, 9, 1]) {
      const bytes = legacyTile(target, percent, { odd: percent % 3 === 0 })
      const d = open(bytes)
      const info = inspectDocument(d).layers[0].patternSampling
      assert.equal(info.target, target)
      assert.equal(info.percent, percent)
      assert.ok(info.matched >= 64 && info.matched >= info.samples * 0.98)
      assert.equal(diff(d).max, 0)
      assert.deepEqual(save(d), bytes)
      const standard = snapshot(d)
      delete standard.layers.at(-1).patternSampling
      assert.ok(diff(standard).affected > 0)
      const withoutPage = renderDocument({ ...d, composite: null, recompose: true })
      assert.equal(compareCanvases(withoutPage, d.composite).max, 0)
      assert.equal(d.patterns.length, 1)
    }
  })

  test('old ' + target + ' survives another foreground layer and explicit conversion removes the warning', () => {
    const d = open(legacyTile(target))
    const id = d.layers.at(-1).id
    assert.ok(warned(d))
    assert.ok(migrationReport(d).layers[0].notes.some((n) => n.code === 'patternScale' && n.message.includes('采样点')))
    const painted = snapshot(d)
    edit(painted, { op: 'rect', x: 12, y: 8, width: 57, height: 44, color: '#193366' })
    edit(painted, { op: 'text', font: 'ArialMT', text: 'Fabric', x: 8, y: 81, size: 22 })
    const reopened = verifySaved(painted, save(painted, { psb: true }))
    const hint = locate(reopened, id).l.patternSampling
    assert.equal(hint.target, target)
    assert.ok(hint.samples < d.layers.at(-1).patternSampling.samples)
    assert.equal(diff(reopened).max, 0)
    const converted = snapshot(d)
    edit(converted, { op: 'pattern', action: 'smooth', target, id })
    assert.equal(diff(converted).max, 0)
    assert.equal(warned(converted), false)
    assert.equal(inspectDocument(converted).layers[0].patternSampling, undefined)
    const saved = verifySaved(converted, save(converted))
    assert.equal(saved.patterns.length, 2)
    assert.equal(diff(saved).max, 0)
    assert.equal(warned(saved), false)
    assert.equal(warned(d), true)
    assert.equal(d.patterns.length, 1)
  })
}

test('unreliable references, current sampling and intentional scale edits stay on the normal path', () => {
  for (const opt of [{ modern: true }, { flat: true }, { explicit: true }]) {
    const d = open(legacyTile('overlay', 81, opt))
    assert.equal(inspectDocument(d).layers[0].patternSampling, undefined)
  }
  const d = open(legacyTile())
  for (const patch of [
    { mode: 'CMYK' }, { depth: 16 }, { missingLayers: true }, { composite: null },
    { versionInfo: { hasRealMergedData: false } }, { patterns: [] },
  ]) assert.equal(detectPatternSampling({ ...d, ...patch }), undefined)
  const ctx = d.composite.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 25, 97)
  assert.equal(detectPatternSampling(d), undefined)
  const id = d.layers.at(-1).id
  edit(d, { op: 'effect', kind: 'patternOverlay', id, scale: 0.74 })
  assert.equal(inspectDocument(d).layers[0].patternSampling, undefined)
  assert.equal(warned(d), false)
})
