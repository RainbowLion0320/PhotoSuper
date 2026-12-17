import '../cli/engine.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  applyOperation as edit,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { unzipSync } from 'fflate'
import { file } from './migration-batch-fixture.js'
import { migrateProjects } from '../core/project-migration.js'
import { testLine } from './line-fixture.js'

const flags = (l) =>
  l.vectorOrigination.keyDescriptorList.map((c) => [c.keyOriginLineArrowStart, c.keyOriginLineArrowEnd])
for (const depth of [8, 16, 32])
  for (const psb of [false, true]) {
    test(
      'Live line endpoints survive repair in both layer and saved path, ' +
        depth +
        ' ' +
        (psb ? 'PSB' : 'PSD'),
      async () => {
        const fresh = open(testLine(depth, psb, false, 2))
        assert.ok(!fresh.lineOriginGaps)
        for (const l of [...fresh.layers.slice(1), ...fresh.savedPaths])
          assert.deepEqual(flags(l), [[false, false]])
        const old = testLine(depth, psb, true, 2)
        const input = old.slice(),
          d = open(old)
        assert.equal(d.lineOriginGaps, 4)
        assert.deepEqual(save(d), old)
        const chunks = []
        const record = await migrateProjects(
          [file(old, 'line.' + (psb ? 'psb' : 'psd'))],
          {},
          { write: (c) => chunks.push(c) },
        )
        const row = record.files[0]
        assert.ok(row.output, JSON.stringify(row))
        assert.ok(row.warnings.some((s) => s.includes('箭头开关')))
        const migrated = unzipSync(Buffer.concat(chunks))[row.output]
        const checked = verifySaved(d, migrated)
        assert.ok(!checked.lineOriginGaps)
        assert.deepEqual(save(checked, { repairPaths: true }), migrated)
        assert.deepEqual(old, input)
        for (const l of [...checked.layers.slice(1), ...checked.savedPaths])
          assert.deepEqual(flags(l), [[false, false]])
        const a = scanPSD(old),
          b = scanPSD(migrated)
        assert.deepEqual(old.subarray(a.composite), migrated.subarray(b.composite))
        for (const [i, r] of a.records.entries()) {
          const other = b.records[i]
          for (const [k, tag] of r.blocks.entries()) {
            const q = other.blocks[k]
            assert.equal(q.key, tag.key)
            if (tag.key !== 'vogk')
              assert.deepEqual(old.subarray(tag.start, tag.end), migrated.subarray(q.start, q.end))
          }
          assert.deepEqual(
            old.subarray(r.dataStart, r.dataEnd),
            migrated.subarray(other.dataStart, other.dataEnd),
          )
        }
        const converted = open(save(d, { psb: !psb }))
        assert.equal(converted.psb, !psb)
        assert.ok(!converted.lineOriginGaps)
        edit(d, { op: 'set', id: d.layers[1].id, name: 'Edited' })
        const renamed = verifySaved(d, save(d))
        assert.equal(renamed.layers[1].name, 'Edited')
        assert.ok(!renamed.lineOriginGaps)
      },
    )
  }
test('An existing true arrow flag is preserved while the missing one is added', () => {
  const d = create(125, 112, '#9a6f49')
  edit(d, { op: 'shape', kind: 'line', x: 4, y: 10, x2: 120, y2: 85, strokeWidth: 6 })
  const r = d.layers[1].vectorOrigination.keyDescriptorList[0]
  delete r.keyOriginLineArrowStart
  r.keyOriginLineArrowEnd = true
  r.keyOriginLineArrowWidth = 7
  r.keyOriginLineArrowLength = 9
  r.keyOriginLineArrowConcavity = 25
  const c = open(save(d))
  const out = open(save(c, { repairPaths: true }))
  assert.deepEqual(flags(out.layers[1]), [[false, true]])
  assert.equal(out.layers[1].vectorOrigination.keyDescriptorList[0].keyOriginLineArrowConcavity, 25)
})

test('Horizontal and vertical legacy two-knot strokes remain editable paths', () => {
  for (const y2 of [43, 119]) {
    const d = create(240, 180, '#fffaff')
    const x2 = y2 === 43 ? 127 : 24
    const id = edit(d, {
      op: 'shape',
      kind: 'line',
      x: 24,
      y: 43,
      x2,
      y2,
      color: '#ba240d',
      strokeWidth: 5,
      dashes: [11, 7],
    })
    const origin = d.layers[1].vectorOrigination.keyDescriptorList[0]
    assert.ok(d.layers[1].vectorMask.paths[0].open)
    delete origin.keyShapeInvalidated
    delete origin.keyOriginBoxCorners
    if (x2 === 24)
      origin.keyOriginShapeBoundingBox.left.value = origin.keyOriginShapeBoundingBox.right.value = 24
    if (y2 === 43)
      origin.keyOriginShapeBoundingBox.top.value = origin.keyOriginShapeBoundingBox.bottom.value = 43
    edit(d, { op: 'path', action: 'save', id, name: 'Stroke' })
    const b = save(d),
      old = open(b)
    assert.equal(old.lineOriginGaps, 2)
    assert.deepEqual(b, save(old))
    const raw = save(old, { repairPaths: true })
    const fixed = verifySaved(old, raw)
    assert.equal(fixed.lineOriginGaps, undefined)
    for (const part of [fixed.layers[1], fixed.savedPaths[0]]) {
      const line = part.vectorOrigination.keyDescriptorList[0]
      assert.ok(line.keyShapeInvalidated)
      const box = line.keyOriginShapeBoundingBox
      assert.ok(box.top.value < box.bottom.value && box.left.value < box.right.value)
    }
    assert.equal(fixed.layers[1].vectorMask.paths[0].knots.length, 2)
    assert.deepEqual(
      fixed.layers[1].vectorStroke.lineDashSet.map((u) => u.value),
      [11, 7],
    )
    assert.deepEqual(raw.subarray(scanPSD(raw).composite), b.subarray(scanPSD(b).composite))
  }
})

test('Filled arrow contour matches Photoshop endpoints and is independent of the layer stroke', () => {
  let d = create(712, 486, '#ffffff')
  const id = edit(d, {
    op: 'shape',
    kind: 'line',
    x: 93,
    y: 108.5,
    x2: 516,
    y2: 108.5,
    lineWeight: 5,
    strokeWidth: 1,
    color: '#ff2008',
    strokeColor: '#000000',
    position: 'center',
    arrowWidth: 25,
    arrowLength: 38,
    arrowConcavity: 20,
    arrowStart: true,
    arrowEnd: true,
  })
  const expected = [
    [124.92, 111],
    [131, 121],
    [93, 108.5],
    [131, 96],
    [124.92, 106],
    [484.08, 106],
    [478, 96],
    [516, 108.5],
    [478, 121],
    [484.08, 111],
  ]
  d = verifySaved(d, save(d))
  const shape = d.layers[1]
  assert.deepEqual(
    shape.vectorMask.paths[0].knots.map((k) => k.points.slice(2, 4).map((x) => +x.toFixed(3))),
    expected,
  )
  assert.ok(!shape.vectorMask.paths[0].open)
  assert.equal(shape.vectorStroke.lineWidth.value, 1)
  const line = shape.vectorOrigination.keyDescriptorList[0]
  assert.ok(line.keyOriginLineWidthArrowUnitPixels && line.keyOriginLineLengthArrowUnitPixels)
  assert.equal(line.keyOriginLineWeight, 5)
  edit(d, { op: 'editShape', id, arrowStart: false, arrowConcavity: -10, lineWeight: 6 })
  edit(d, { op: 'editShape', id, matrix: [0.5, 0, 0, 0.5, 0, 0] })
  const saved = save(d),
    q = verifySaved(d, saved).layers[1]
  assert.equal(q.vectorMask.paths[0].knots.length, 7)
  const changed = q.vectorOrigination.keyDescriptorList[0]
  assert.equal(changed.keyOriginLineWeight, 3)
  assert.equal(changed.keyOriginLineArrowLength, 19)
  assert.equal(changed.keyOriginLineArrowWidth, 12.5)
  assert.deepEqual(flags(q), [[false, true]])
  assert.throws(() => edit(d, { op: 'editShape', id, arrowConcavity: 51 }))
  assert.throws(() => edit(d, { op: 'editShape', id, lineWeight: -1 }))
  assert.deepEqual(saved, save(d))
})
