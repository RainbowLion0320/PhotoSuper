import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { compositePlanes, unpackRows } from '../core/merged.js'
import { matchesFloatMatte } from '../core/float-matte.js'
import { hdrCases, hdrSolids } from './hdr-solids.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { renderTile } from '../core/compositor.js'
import { verifySaved } from '../core/audit.js'
import { openDocument, createDocument, applyOperation, saveDocument } from '../core/document.js'

test('HDR fills keep signed native samples through both descriptor encodings and uncached redraw', () => {
  for (const [file, source, stripes] of hdrSolids()) {
    const bytes = saveDocument(source)
    const doc = verifySaved(source, bytes)
    const scan = scanPSD(bytes)
    const planes = [0, 1, 2].map(k => originalPlane(bytes, scan, k))
    assert.deepEqual(saveDocument(doc), bytes)
    for (const layer of doc.layers.slice(1)) {
      layer.forceVector = true
      layer.canvas = undefined
    }
    const tile = renderTile(doc, { x: 0, y: 0, w: 256, h: 32 }, doc.layers, null, true)
    for (let j = 0; j < 256 * 32; j++) {
      for (let k = 0; k < 3; k++) {
        const value = stripes[(j & 255) >> 4][k]
        // Photoshop 27.4 also projects fully opaque RGB onto white.
        // Only the merged image takes these two single-precision rounds.
        const projected = Math.fround(1 - Math.fround(1 - value))
        assert.equal(planes[k][j], projected, file)
        assert.equal(tile[4 * j + k], value, file)
      }
    }
  }
})

test('CS3 opaque shapes retain the unprojected linear sample after a preview rebuild', () => {
  for (const [file, source, stripes] of hdrSolids()) {
    const doc = openDocument(saveDocument(source))
    doc.versionInfo = { readerName: 'Adobe Photoshop CS3' }
    applyOperation(doc, { op: 'rebuildComposite' })
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    const scan = scanPSD(bytes)
    for (let k = 0; k < 3; k++) {
      const plane = originalPlane(bytes, scan, k)
      for (let j = 0; j < plane.length; j++) {
        assert.equal(plane[j], stripes[(j & 255) >> 4][k], file)
      }
    }
  }
})

test('a full-size vector fill fits both canvas axes without padding through the limit', () => {
  for (const [width, height] of [[16384, 4], [4, 16384]]) {
    const d = createDocument(width, height)
    const id = applyOperation(d, { op: 'shape', kind: 'rectangle', x: 0, y: 0,
      width, height, color: '#178dcc' })
    const doc = verifySaved(d, saveDocument(d))
    const l = doc.layers.find(l => l.id === id)
    assert.deepEqual([l.left, l.top, l.canvas.width, l.canvas.height], [0, 0, width, height])
    const ctx = doc.composite.getContext('2d')
    for (const [x, y] of [[0, 0], [width - 1, height - 1]])
      assert.deepEqual([...ctx.getImageData(x, y, 1, 1).data], [23, 141, 204, 255])
  }
})

test('normal HDR layers reproduce the native 2026 planar digest including transparency and signed light', () => {
  const digest = createHash('sha256')
  let total = 0
  for (const [file, source] of hdrCases()) {
    const doc = openDocument(saveDocument(source))
    doc.versionInfo = { readerName: 'Adobe Photoshop 2026' }
    for (const layer of doc.layers)
      if (layer.type === 'vector') layer.forceVector = true
    applyOperation(doc, { op: 'rebuildComposite' })
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (const plane of compositePlanes(bytes, scan).list) {
      const data = unpackRows(plane, doc.width * 4, doc.height, scan.psb)
      digest.update(data)
      total += data.length / 4
    }
  }
  assert.equal(total, 720896)
  assert.equal(digest.digest('hex'), 'e63fd56101ff9c2ebc6180f20073b665fd668b748f4d08505cff6a68cda33832')
})

test('HDR unmatting requires exact reprojection, including on almost invisible pixels', () => {
  const f = Math.fround
  let different = 0
  for (const value of [-0.875, -0.0425, 0.00001, 0.47219, 1.85, 4]) {
    const v = f(value)
    for (let i = 1; i < 255; i++) {
      const a = f(i / 255)
      const once = f(v * a + 1 - a)
      const twice = f(1 - f(f(1 - v) * a))
      if (once !== twice) different++
      assert.ok(matchesFloatMatte(v, a, once))
      assert.ok(matchesFloatMatte(v, a, twice))
      const u = new Uint32Array(new Float32Array([Math.max(once, twice)]).buffer)
      u[0] += twice < 0 ? -1 : 1
      assert.equal(matchesFloatMatte(v, a, new Float32Array(u.buffer)[0]), false)
    }
  }
  assert.ok(different > 100)
})
