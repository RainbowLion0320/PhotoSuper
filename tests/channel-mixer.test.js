import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { channelMixer } from '../core/ink-mixer.js'
import { applyOperation as edit, createDocument, openDocument, saveDocument } from '../core/document.js'
import { nativeData, attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

test('RGB mixer truncates signed weights, includes the constant, and rounds only after summing', () => {
  const a = {
    red: { red: 88, green: 8, blue: 7, constant: -3 },
    green: { green: 17 },
    blue: { blue: -20, constant: 50 },
  }
  const source = structuredClone(a)
  const out = []
  channelMixer(a, 16)(out, 1, 1, 1)
  assert.deepEqual(
    out.map((x) => x * 32768),
    [32736, 5568, 9856],
  )
  channelMixer({ red: { red: 50 }, green: { green: 90 }, blue: { blue: 99 } }, 8)(out, 1, 1, 1)
  assert.deepEqual(
    out.map((x) => Math.round(x * 255)),
    [128, 229, 252],
  )
  assert.deepEqual(a, source)
})

test('CMYK mixer works on ink amounts and keeps monochrome output on K only', () => {
  const p = []
  channelMixer({ cyan: { cyan: 100, black: 15 }, black: { black: 90 } }, 16, true)(p, 1, 0.75, 0.5, 0)
  assert.deepEqual(
    p.map((v) => Math.round((1 - v) * 32768)),
    [4896, 8192, 16384, 29472],
  )
  channelMixer({ monochrome: true, gray: { cyan: 50, black: 100 } }, 8, true)(p, 0, 0, 0, 1)
  assert.deepEqual(
    p.map((v) => Math.round((1 - v) * 255)),
    [0, 0, 0, 128],
  )
})

test('an editable 32-bit mixer retains negative samples, highlight headroom and signed constants', () => {
  const d = createDocument(2, 1, '#ffffff', { depth: 32 })
  const input = Float32Array.of(-0.5, 1.75, 1.25, 1, 2, -1, 0.5, 1)
  attachData(d.layers[0].canvas, { width: 2, height: 1, data: input })
  const id = edit(d, {
    op: 'adjustment',
    kind: 'channel mixer',
    settings: { 'blue.constant': 50, 'red.constant': -20 },
  })
  const bytes = saveDocument(d)
  verifySaved(d, bytes)
  const reopened = openDocument(bytes)
  assert.deepEqual(nativeData(reopened.layers[0].canvas).data, input)
  assert.equal(reopened.layers.find((l) => l.id === id).adjustment.red.constant, -20)
  const actual = nativeData(reopened.composite).data
  const expected = [-0.5 - 102 / 1024, 1.75, 1.5, 1, 2 - 102 / 1024, -1, 0.75, 1]
  for (let i = 0; i < expected.length; i++)
    assert.ok(Math.abs(actual[i] - expected[i]) < 3e-7, i + ' ' + actual[i])
})
