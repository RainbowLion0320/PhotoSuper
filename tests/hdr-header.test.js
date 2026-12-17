import test from 'node:test'
import assert from 'node:assert/strict'
import { headers } from './hdr-header.js'
import { openDocument, saveDocument, applyOperation } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { convertedColorBlock, colorModeBlock } from '../core/hdr-header.js'
import { observations } from './stack-fixture.js'

test('HDR toning is present in converted, imported, streaming and developed 32-bit documents and removed at 16-bit', async () => {
  const files = await headers()
  assert.equal(files.size, 24)
  const pristine = colorModeBlock(32)
  for (const [name, bytes] of files) {
    const scan = scanPSD(bytes),
      depth = name.includes('lower') ? 16 : 32
    assert.equal(scan.depth, depth, name)
    assert.equal(scan.psb, name.endsWith('.psb'), name)
    const mode = bytes.subarray(26, scan.resources)
    if (depth === 32) {
      assert.deepEqual(Uint8Array.from(mode), pristine, name)
      assert.equal(Buffer.from(mode.subarray(4, 8)).toString(), 'hdrt')
      assert.ok(Buffer.from(mode).includes(Buffer.from('hdra')))
    } else assert.equal(mode.length, 4, name)
    const doc = openDocument(bytes)
    assert.ok(doc.compatibility.editable, name)
    assert.deepEqual(Buffer.from(saveDocument(doc)), Buffer.from(bytes), name)
  }
})

test('32-bit to 32-bit color changes retain custom HDR settings, including opaque extension bytes', () => {
  const original = saveDocument(observations(32, 'RGB', 3))
  const changed = Buffer.from(original)
  // A distinct author-set HDR exposure. The remaining bytes are untouched.
  changed.writeFloatBE(0.42, 38)
  const src = scanPSD(changed)
  const expected = changed.subarray(26, src.resources)
  assert.deepEqual(convertedColorBlock(changed, src, 1, 32), expected)
  const copy = openDocument(changed)
  applyOperation(copy, { op: 'convertMode', mode: 'Grayscale', depth: 32 })
  const output = saveDocument(copy)
  assert.deepEqual(Buffer.from(output.subarray(26, scanPSD(output).resources)), expected)
  assert.notDeepEqual(Buffer.from(colorModeBlock(32)), expected)
})
