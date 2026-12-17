import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { polygonFile } from './polygon-fixture.js'
import { applyOperation, openDocument, saveDocument, snapshot } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { migrateProjects } from '../core/project-migration.js'
import { file } from './migration-batch-fixture.js'

function checkOrigins(d) {
  assert.equal(d.polygonOriginGaps, undefined)
  for (const items of [d.layers.slice(1), d.savedPaths]) {
    assert.equal(items.length, 2)
    for (const [index, layer] of items.entries()) {
      const [o] = layer.vectorOrigination.keyDescriptorList
      assert.equal(o.keyOriginType, 8)
      assert.equal(o.keyOriginPolySides, index ? 5 : 7)
      assert.equal(o.keyOriginPolyStarRatio, index ? 0.45 : 1)
      assert.equal(o.keyOriginPolyPixelHSF, 1)
      assert.equal(o.keyOriginBoxCorners.length, 4)
      assert.deepEqual(o.keyOriginBoxCorners, o.keyOriginPolyPreviousTightBoxCorners)
    }
  }
}

for (const psb of [false, true]) {
  for (const depth of [8, 16, 32]) {
    test(`Live polygons and saved stars retain both origin boxes in ${depth}-bit ${psb ? 'PSB' : 'PSD'}`, () => {
      checkOrigins(openDocument(polygonFile(depth, psb)))
      for (const missing of [1, 2, 3]) {
        const original = polygonFile(depth, psb, missing)
        const saved = original.slice()
        const doc = openDocument(original)
        assert.equal(doc.polygonOriginGaps, 4)
        assert.equal(doc.lineOriginGaps, undefined)
        assert.deepEqual(saveDocument(doc), saved)
        const fixed = saveDocument(doc, { repairPaths: true })
        const copy = verifySaved(doc, fixed)
        checkOrigins(copy)
        assert.deepEqual(saveDocument(copy, { repairPaths: true }), fixed)
        assert.deepEqual(original, saved)
        const a = scanPSD(original)
        const b = scanPSD(fixed)
        assert.deepEqual(original.subarray(a.composite), fixed.subarray(b.composite))
        for (const [i, row] of a.records.entries()) {
          const other = b.records[i]
          assert.deepEqual(original.subarray(row.dataStart, row.dataEnd), fixed.subarray(other.dataStart, other.dataEnd))
        }
        checkOrigins(openDocument(saveDocument(doc, { psb: !psb })))
        applyOperation(doc, { op: 'set', id: doc.layers[1].id, name: 'Edited polygon' })
        const renamed = verifySaved(doc, saveDocument(doc))
        checkOrigins(renamed)
        assert.equal(renamed.layers[1].name, 'Edited polygon')
      }
    })
  }
}

test('Batch migration reports repaired polygon fields, preserves input and allows later live edits', async () => {
  const original = polygonFile(8, false, 3)
  const input = original.slice()
  const chunks = []
  const report = await migrateProjects([file(input, 'polygon.psd')], {}, { write: c => chunks.push(c) })
  const row = report.files[0]
  assert.ok(!row.unchanged && row.output && row.warnings.some(v => v.includes('多边形')))
  assert.deepEqual(input, original)
  const d = openDocument(unzipSync(Buffer.concat(chunks))[row.output])
  checkOrigins(d)
  const before = snapshot(d)
  const id = d.layers[2].id
  applyOperation(d, { op: 'editShape', id, kind: 'star', sides: 9, ratio: 0.625,
    x: 140, y: 34, width: 89, height: 100, strokeColor: '#540285' })
  const edited = verifySaved(d, saveDocument(d, { psb: true }))
  const [entry] = edited.layers[2].vectorOrigination.keyDescriptorList
  assert.equal(entry.keyOriginPolySides, 9)
  assert.equal(entry.keyOriginPolyStarRatio, 0.625)
  assert.equal(entry.keyOriginPolyPixelHSF, 1)
  assert.deepEqual(entry.keyOriginBoxCorners, entry.keyOriginPolyTrueRectCorners)
  checkOrigins(before)
})
