import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stopCard, gradientData, gradientKinds } from './gradient-handoff.js'
import { compatibilityFor, photoshopRisks } from '../core/adjustment-risk.js'
import { adjustmentSource } from '../core/adjustment-source.js'
import { protectedCopy } from '../core/protected-copy.js'
import { verifySaved } from '../core/audit.js'
import { compareCanvases } from '../core/difference.js'
import { openDocument, renderDocument, saveDocument, applyOperation } from '../core/document.js'

test('Photoshop accepts 100 stops per list, larger gradients stay editable in protected copies', () => {
  for (const kind of gradientKinds) {
    const safe = stopCard(kind, 100)
    assert.deepEqual(photoshopRisks(safe), [], kind)
    const source = stopCard(kind, 101)
    const original = saveDocument(source)
    const risks = compatibilityFor(source).photoshop
    assert.equal(risks.length, 1, kind)
    assert.equal(risks[0].code, 'gradientStopLimit')
    assert.equal(risks[0].id, source.layers[1].id)
    const { doc } = protectedCopy(source)
    const saved = verifySaved(doc, saveDocument(doc, { psb: true }))
    assert.equal(saved.layers.at(-1).name, 'Badge')
    assert.deepEqual(photoshopRisks(saved), [])
    assert.equal(compareCanvases(renderDocument(saved), renderDocument(source)).max, 0, kind)
    const nested = openDocument(adjustmentSource(gradientData(saved)))
    assert.equal(photoshopRisks(nested)[0].kind, risks[0].kind, kind)
    assert.deepEqual(nested.layers[1].vectorFill, source.layers[1].vectorFill)
    assert.deepEqual(nested.layers[1].adjustment, source.layers[1].adjustment)
    assert.deepEqual(nested.layers[1].effects, source.layers[1].effects)
    applyOperation(nested, { op: 'set', id: nested.layers[1].id, opacity: 0.75 })
    assert.equal(photoshopRisks(verifySaved(nested, saveDocument(nested)))[0].code, 'gradientStopLimit')
    assert.deepEqual(saveDocument(source), original)
  }
})
