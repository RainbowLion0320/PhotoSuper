import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { readFileSync } from 'node:fs'
import { selectionNetwork } from '../core/selection-net.js'
import { clearWeakIslands, createOfflineDetector } from '../core/offline-selection.js'
import { detectionPixels } from '../core/selection-input.js'
import { prepareSubject } from '../core/subject.js'
import { plateSamples } from '../core/channels.js'
import {
  createDocument,
  saveDocument,
  applyOperation,
  openDocument,
  renderDocument,
} from '../core/document.js'
import { coverageBytes, selectionWeight } from '../core/selection-mask.js'
import { detectRegions } from '../core/face-detect.js'

const wasm = readFileSync('assets/selection-kernels.wasm')
const weight = (k) => readFileSync('assets/' + k + '-model.bin')
test('Local detectors are fixed, self-contained and preserve the padded input across repeated inference', () => {
  const module = new WebAssembly.Module(wasm)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const model = weight('people')
  const net = selectionNetwork(module, model, 'people')
  for (let i = 0; i < net.input.length; i += 4) net.input[i] = Math.sin(i / 19)
  const expected = net.input.slice()
  const first = net.infer().people.data.slice()
  assert.deepEqual(net.input, expected)
  assert.deepEqual(net.infer().people.data, first)
  assert.ok(first.every(Number.isFinite))
  assert.throws(() => selectionNetwork(module, model, 'face'), /版本/)
  assert.throws(() => selectionNetwork(module, model, 'people', { width: 256, height: 128 }), /比例/)
  assert.throws(() => selectionNetwork(module, model.subarray(0, 128), 'people'))
})
test('Cropped people are constrained to the rectangle and layer alpha through guided refinement, selection history, and channel output', async () => {
  const d = createDocument(100, 90)
  const layer = d.layers[0],
    g = layer.canvas.getContext('2d')
  g.fillStyle = '#5522aa'
  g.fillRect(0, 0, 100, 90)
  g.clearRect(31, 32, 11, 11)
  g.clearRect(0, 0, 100, 10)
  const before = saveDocument(d)
  const request = { kind: 'people', x: 18, y: 10, width: 65, height: 50, engine: 'auto' }
  const provider = {
    vision() {
      assert.fail('rectangular people requests use the bundled detector')
    },
    offline({ kind, width, height, pixels }) {
      assert.equal(kind, 'people')
      assert.equal(width, 65)
      assert.equal(height, 50)
      assert.equal(pixels.length, 65 * 50 * 4)
      return { width: 7, height: 4, mask: new Uint8Array(28).fill(255) }
    },
  }
  const result = await prepareSubject(d, request, layer, provider)
  assert.equal(result.sourceEngine, 'offline')
  applyOperation(d, result)
  assert.deepEqual(saveDocument(d), before)
  assert.equal(selectionWeight(d.selection, 30, 24), 255)
  assert.equal(selectionWeight(d.selection, 34, 38), 0)
  for (let i = 0; i < 100; i++)
    for (let j = 0; j < 90; j++)
      if (i < 18 || j < 10 || i >= 83 || j >= 60) assert.equal(selectionWeight(d.selection, i, j), 0)
  const prior = coverageBytes(d.selection, d)
  await assert.rejects(prepareSubject(d, { ...request, engine: 'vision' }, layer, provider), /离线模型/)
  await assert.rejects(
    prepareSubject(d, { ...request, engine: 'quick' }, layer, {
      offline: () => ({ width: 2, height: 2, mask: new Uint8Array(2) }),
    }),
    /尺寸/,
  )
  await assert.rejects(prepareSubject(d, { ...request, engine: 'local' }, layer, provider), /选择人物/)
  await assert.rejects(prepareSubject(d, { kind: 'people', x: 12 }, layer, provider))
  assert.deepEqual(coverageBytes(d.selection, d), prior)
  applyOperation(d, { op: 'saveSelection', name: '人物' })
  applyOperation(d, { op: 'maskFromSelection', id: layer.id })
  const re = openDocument(saveDocument(d))
  assert.ok(re.layers[0].mask)
  assert.equal(re.plates[0].name, '人物')
  for (const op of [
    { kind: 'mask', id: re.layers[0].id },
    { kind: 'channel', index: 0 },
  ]) {
    applyOperation(re, { op: 'select', ...op })
    assert.deepEqual(coverageBytes(re.selection, re), prior)
  }
})
test('Superseded selection jobs cannot fall through to color selection or overwrite a new selection', async () => {
  const doc = createDocument(20, 10, '#2366aa')
  const provider = {
    obsolete: false,
    async offline() {
      provider.obsolete = true
      return { mask: Uint8Array.of(255), width: 1, height: 1 }
    },
  }
  await assert.rejects(prepareSubject(doc, { kind: 'subject' }, doc.layers[0], provider), /取消/)
})
test('Offline face and people requests stay bounded, are lazy and fail on blank images', async () => {
  const loaded = []
  const offline = createOfflineDetector(wasm, (k) => {
    loaded.push(k)
    return weight(k)
  })
  await assert.rejects(offline({ kind: 'unknown' }), /类型/)
  await assert.rejects(offline({ kind: 'people', width: 7000, height: 1 }), /尺寸/)
  assert.equal(loaded.length, 0)
  const doc = createDocument(256, 144, '#808080')
  const empty = renderDocument(doc)
  const r = await detectRegions(empty, { engine: 'offline', provider: { offline } })
  assert.deepEqual(r, { engine: 'offline', faces: [] })
  assert.deepEqual(loaded, ['face'])
  await assert.rejects(
    prepareSubject(doc, { kind: 'people', engine: 'offline' }, doc.layers[0], { offline }),
    /人物/,
  )
  await assert.rejects(
    prepareSubject(doc, { kind: 'people', engine: 'quick' }, doc.layers[0], { offline }),
    /人物/,
  )
  assert.deepEqual(loaded, ['face', 'objects'])
})
test('Sampling is alpha weighted, owns its buffer and caps the longest edge, even for long strips', () => {
  const data = new Uint8ClampedArray(4096 * 4)
  for (let j = 0; j < data.length; j += 8) data.set([255, 0, 0, 0, 0, 0, 255, 255], j)
  const v = detectionPixels({ data, width: 4096, height: 1 }, 'subject')
  assert.equal(v.width, 2048)
  assert.equal(v.height, 1)
  assert.deepEqual(Array.from(v.pixels.subarray(0, 4)), [0, 0, 255, 128])
  const q = detectionPixels({ data, width: 4096, height: 1 }, 'object', { x: 18, y: 0, width: 20, height: 1 })
  structuredClone(q.pixels, { transfer: [q.pixels.buffer] })
  assert.equal(data.length, 16384)
})
test('Drop isolated model noise only, retaining dim connected and diagonal strands', () => {
  const a = Uint8Array.from([0, 1, 2, 0, 0, 0, 1, 2, 0, 0, 3, 1, 0, 0, 0, 1, 0, 0, 0, 0, 255, 0, 0, 0])
  assert.deepEqual(
    Array.from(clearWeakIslands(a, 8)),
    [0, 1, 2, 0, 0, 0, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0],
  )
})

test('16-bit selections share the stable Photoshop word grid with layer masks and preserve prior plate precision', () => {
  for (const psb of [false, true]) {
    const d = createDocument(256, 1, '#336699', { depth: 16, psb })
    const mask = Uint8ClampedArray.from({ length: 256 }, (_, i) => i)
    applyOperation(d, { op: 'channel', action: 'add', name: 'native', value: 0 })
    d.plates[0].samples = Uint16Array.from({ length: 256 }, (_, i) => i * 257)
    const before = d.plates[0].samples.slice()
    applyOperation(d, {
      op: 'select',
      kind: 'coverage',
      coverage: { x: 0, y: 0, width: 256, height: 1, mask },
    })
    applyOperation(d, { op: 'saveSelection', name: 'selection' })
    applyOperation(d, { op: 'maskFromSelection', id: d.layers[0].id })
    const copy = openDocument(saveDocument(d))
    assert.deepEqual(plateSamples(copy, 0), before)
    const expected = Uint16Array.from(mask, (v) =>
      Math.round((Math.round((v * 32768) / 255) * 65535) / 32768),
    )
    assert.deepEqual(plateSamples(copy, 1), expected)
  }
})
