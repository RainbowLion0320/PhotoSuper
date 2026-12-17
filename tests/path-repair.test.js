import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { pressCard } from './jpeg-fixture.js'
import { file } from './migration-batch-fixture.js'
import { migrateProjects } from '../core/project-migration.js'
import { openDocument, saveDocument, applyOperation } from '../core/document.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { scanPSD } from '../core/preserve.js'
import { missingPathOrigins } from '../core/path-repair.js'
import { resources, replaceResources, be32 } from '../core/resources.js'
import { concatBytes } from '../core/channel-bytes.js'

function emptyOrigin(bytes) {
  const scan = scanPSD(bytes)
  const data = resources(bytes, scan).find((r) => r.id === 3000).payload
  const roots = readDescriptor(data).at('keyRootDescriptorList')
  const first = readDescriptor(data, roots.data + 8, false)
  const list = first.at('keyDescriptorList')
  assert.ok(list.payload.length > 4)
  const payload = concatBytes([data.subarray(0, list.data), be32(0), data.subarray(list.end)])
  return replaceResources(bytes, scan, new Map([[3000, payload]]))
}
test('mixed saved work path and live shape write explicit curve descriptors in PSD and PSB', async () => {
  for (const psb of [false, true]) {
    const d = pressCard()
    const good = saveDocument(d, { psb })
    const check = (bytes) => {
      assert.equal(missingPathOrigins(bytes, scanPSD(bytes)), 0)
      const x = openDocument(bytes)
      assert.deepEqual(
        x.savedPaths.map((p) => p.name),
        ['裁切', '产品'],
      )
      assert.equal(x.savedPaths[0].vectorOrigination.keyDescriptorList[0].keyShapeInvalidated, true)
      assert.equal(x.savedPaths[1].vectorOrigination.keyDescriptorList[0].keyOriginType, 1)
      assert.equal(x.clippingPath.name, '裁切')
    }
    check(good)
    const broken = emptyOrigin(good)
    const doc = openDocument(broken)
    assert.equal(doc.pathOriginGaps, true)
    assert.equal(missingPathOrigins(broken, scanPSD(broken)), 1)
    assert.deepEqual(saveDocument(doc), broken)
    const fixed = saveDocument(doc, { repairPaths: true })
    check(fixed)
    assert.deepEqual(fixed, good)
    check(saveDocument(doc, { psb: !psb }))
    applyOperation(doc, { op: 'set', id: doc.layers[0].id, name: 'Edited' })
    check(saveDocument(doc))
    const chunks = []
    const report = await migrateProjects(
      [file(broken, psb ? 'old.psb' : 'old.psd')],
      {},
      { write: (chunk) => chunks.push(chunk) },
    )
    assert.equal(report.files[0].unchanged, false)
    assert.ok(report.files[0].warnings.some((x) => x.includes('修复')))
    const migrated = unzipSync(Buffer.concat(chunks))[report.files[0].output]
    check(migrated)
    assert.deepEqual(migrated, good)
  }
})
