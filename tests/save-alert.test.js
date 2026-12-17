import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyOperation, flatten, openDocument, saveDocument } from '../core/document.js'
import { prepareTextSave, textLayoutNotice, textSaveWarnings } from '../core/text-document.js'
import { verifySaved } from '../core/audit.js'

const original = readFileSync(new URL('../validation/photoshop/cases/type.psd', import.meta.url))

test('Prompt about shared text only when this save really changes layout data', () => {
  for (const [changed, op] of [
    [false, { op: 'set', id: 2, visible: false }],
    [false, { op: 'set', id: 2, name: 'Headline' }],
    [false, { op: 'rebuildComposite' }],
    [true, { op: 'editText', id: 2, text: 'SUNSET' }],
    [true, { op: 'delete', id: 2 }],
    [true, { op: 'text', x: 5, y: 9, text: 'NOTE', size: 12, name: 'Caption' }],
    [true, { op: 'duplicate', id: 2 }],
  ]) {
    const d = openDocument(original)
    applyOperation(d, op)
    const layers = flatten(d.layers)
    const info = d.compatibility.warnings
    assert.deepEqual(info, [textLayoutNotice])
    assert.deepEqual(textSaveWarnings(d, layers, info), changed ? info : [])
    assert.equal(prepareTextSave(d, layers).block !== undefined, changed)
    const other = ['Other risk', ...info]
    assert.deepEqual(textSaveWarnings(d, layers, other), changed ? other : ['Other risk'])
    assert.deepEqual(textSaveWarnings({ ...d, conversion: true }, layers, info), [textLayoutNotice])
    assert.deepEqual(d.compatibility.warnings, [textLayoutNotice])
    verifySaved(d, saveDocument(d))
  }
})
