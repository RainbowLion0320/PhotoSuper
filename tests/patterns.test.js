import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as act,
  snapshot,
} from '../core/document.js'
import { makePattern, readPAT, writePAT, writeGimp } from '../core/pattern-library.js'
import { documentPatterns, verifyPatterns } from '../core/pattern-tool.js'
import { verifySaved } from '../core/audit.js'
import { be32, signature } from '../core/resources.js'
import { concatBytes } from '../core/channel-bytes.js'
const seed = '68bafa34-9ca1-48a6-a210-a2c285a44799'
const tag = (n) => seed.slice(0, -2) + String(n).padStart(2, '0')
const tile = (i = 0, offset = 0) =>
  makePattern(
    15 + i,
    9,
    Uint8Array.from({ length: (15 + i) * 9 * 4 }, (_, k) => k * 47 + offset),
    '织纹 ' + i,
    tag(i),
  )
const reopened = (d) => verifySaved(d, saveDocument(d))
test('Photoshop PAT retains non-square VMAL, Unicode and alpha including invisible color values', () => {
  const list = [tile(), tile(1), tile(2)]
  const bytes = writePAT(list)
  const { entries, extra, warnings } = readPAT(bytes)
  assert.deepEqual(warnings, [])
  assert.equal(entries.length, list.length)
  assert.equal(String.fromCharCode(...extra.subarray(0, 8)), '8BIMphry')
  for (const [i, e] of entries.entries()) {
    assert.equal(e.depth, 8)
    assert.equal(e.mode, 3)
    assert.deepEqual(e.pattern, list[i].pattern)
    assert.deepEqual(e.record, list[i].record)
  }
  assert.deepEqual(writePAT(entries, extra), bytes)
  const short = bytes.slice(0, -extra.length)
  const lib = readPAT(short)
  assert.deepEqual(writePAT(lib.entries, lib.extra), short)
})
test('GIMP PAT validates and expands gray, gray-alpha, RGB and RGBA and roundtrips alpha', () => {
  const name = new TextEncoder().encode('纹理\u0000')
  for (let n = 1; n <= 4; n++) {
    const data = Uint8Array.of(70, 54, 231, 126).slice(0, n)
    const raw = concatBytes([
      be32(24 + name.length),
      be32(1),
      be32(1),
      be32(1),
      be32(n),
      signature('GPAT'),
      name,
      data,
    ])
    const lib = readPAT(raw)
    const p = lib.entries[0].pattern
    assert.equal(p.name, '纹理')
    assert.deepEqual([...p.data], [70, n < 3 ? 70 : 54, n < 3 ? 70 : 231, n % 2 ? 255 : data.at(-1)])
    assert.deepEqual(readPAT(writeGimp(p)).entries[0].pattern.data, p.data)
    assert.throws(() => readPAT(raw.slice(0, -1)))
  }
})
test('capture uses soft selection coverage, layer source, PSD and PSB native mask, edit and linked movement', () => {
  for (const psb of [false, true]) {
    const d = createDocument(24, 22, '#ff4f35')
    d.psb = psb
    const id = d.layers[0].id
    act(d, { op: 'rect', x: 0, y: 0, width: 12, height: 13, color: '#00ffff' })
    const selection = { x: 1, y: 3, width: 2, height: 2, mask: Uint8Array.of(255, 120, 45, 0) }
    act(d, { op: 'pattern', action: 'define', id, name: 'Fabric', selection })
    const original = d.patterns[0]
    assert.deepEqual([...original.data], [255, 79, 53, 255, 255, 79, 53, 120, 255, 79, 53, 45, 0, 0, 0, 0])
    act(d, { op: 'pattern', action: 'define', name: 'Surface', selection })
    assert.deepEqual([...d.patterns[1].data.slice(0, 4)], [0, 255, 255, 255])
    const fill = act(d, { op: 'patternLayer', patternId: '@last', selection, angle: -30, x: 3, y: 7 })
    const origin = d.layers.at(-1)
    assert.equal(origin.left, selection.x)
    assert.equal(origin.top, selection.y)
    // The layer's absolute position is its mask origin. Move by (14,21)
    // as in the original uncropped-cache test and check both coordinates.
    act(d, { op: 'move', id: fill, x: origin.left + 14, y: origin.top + 21 })
    const out = reopened(d)
    const layer = out.layers.at(-1)
    assert.equal(layer.mask.left, selection.x + 14)
    assert.equal(layer.mask.top, selection.y + 21)
    assert.equal(layer.left, layer.mask.left)
    assert.equal(layer.top, layer.mask.top)
    assert.equal(!!out.psb, psb)
    assert.deepEqual(layer.vectorFill.phase, { x: 17, y: 28 })
    assert.deepEqual(out.patterns[0].data, original.data)
    act(out, {
      op: 'patternLayer',
      id: layer.id,
      patternId: original.id,
      angle: -20,
      scale: 1.5,
      x: 2,
      y: 6,
      linked: false,
    })
    act(out, { op: 'move', id: layer.id, x: 18, y: 23 })
    const edited = reopened(out).layers.at(-1).vectorFill
    assert.equal(edited.id, original.id)
    assert.equal(edited.linked, false)
    assert.equal(edited.scale, 1.5)
    assert.equal(edited.angle, -20)
    assert.deepEqual(edited.phase, { x: 2, y: 6 })
  }
})
test('library-only edit retains embedded records, conflicting IDs abort atomically and audit checks the raw data', () => {
  const first = tile()
  const d = createDocument(16, 21, '#317864')
  const bytes = writePAT([first, tile(1)])
  act(d, { op: 'pattern', action: 'import', bytes, index: 0 })
  const out = reopened(d)
  assert.equal(out.patterns.length, 1)
  const base = snapshot(out)
  const conflicting = writePAT([tile(2), tile(0, 1)])
  assert.throws(() => act(out, { op: 'pattern', action: 'import', bytes: conflicting }), /冲突/)
  assert.equal(out.patterns.length, 1)
  assert.equal(out.dirty, false)
  act(out, { op: 'pattern', action: 'import', bytes })
  assert.equal(base.patterns.length, 1)
  assert.equal(out.patterns.length, 2)
  assert.throws(() => verifyPatterns(out, base), /图案/)
  const round = reopened(out)
  assert.deepEqual(writePAT(documentPatterns(round)), bytes)
  const broken = saveDocument(out).slice()
  const pos = Buffer.from(broken).indexOf(first.record.data)
  assert.notEqual(pos, -1)
  broken[pos + 21] ^= 1
  assert.throws(() => verifySaved(out, broken), /图案/)
  assert.deepEqual(openDocument(saveDocument(round)).patterns[0].data, first.pattern.data)
})
test('reject damaged PATs, unknown references and empty captures without adding a layer or resource', () => {
  const d = createDocument(7, 8)
  const bytes = writePAT([tile()])
  for (const n of [0, 10, 36, 132, bytes.length - 1]) assert.throws(() => readPAT(bytes.slice(0, n)))
  for (const at of [0, 4, 6, 10, 14, 22]) {
    const copy = bytes.slice()
    copy[at] = 0xff
    assert.throws(() => readPAT(copy))
  }
  assert.throws(() => act(d, { op: 'pattern', action: 'define', name: 'empty' }), /可见/)
  assert.throws(() => act(d, { op: 'patternLayer', patternId: '@last' }), /图案/)
  assert.throws(() => act(d, { op: 'patternLayer', patternId: 'missing' }), /图案/)
  assert.equal(d.layers.length, 1)
  assert.equal(d.importedPatterns, undefined)
})

test('choose the native pattern table by document depth and report the actual tile precision', () => {
  const bytes = writePAT([tile()])
  for (const [depth, key] of [
    [8, 'Patt'],
    [16, 'Pat2'],
    [32, 'Pat3'],
  ]) {
    for (const psb of [false, true]) {
      const d = createDocument(30, 25, '#219897', { depth, psb })
      act(d, { op: 'pattern', action: 'import', bytes })
      act(d, { op: 'patternLayer', patternId: '@last' })
      const entries = documentPatterns(reopened(d))
      assert.equal(entries[0].record.key, key)
      assert.equal(entries[0].depth, 8)
      assert.deepEqual(writePAT(entries), bytes)
    }
  }
})
