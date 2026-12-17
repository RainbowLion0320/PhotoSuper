import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { createDocument, applyOperation as act, saveDocument, locate, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { readASL, writeASL, stylesFromLayers, subsetStyles } from '../core/style-library.js'
import { sampleStyle } from '../core/style-preview.js'
import { view, signature, be32 } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { addPatterns } from '../core/pattern-tool.js'
import { makePattern } from '../core/pattern-library.js'
import { builtinStyles, copyStyle, pasteStyle } from '../app/style-shelf.js'

function fixture() {
  const d = createDocument(48, 40, '#5577aa')
  const id = act(d, { op: 'rect', x: 8, y: 9, width: 25, height: 22, color: '#aabb11', name: '覆盆子' })
  act(d, { op: 'set', id, opacity: 0.7, fillOpacity: 0.3, blendMode: 'multiply' })
  act(d, {
    op: 'blending',
    id,
    blendIf: [{ channel: 'blue', underlying: [0, 10, 240, 250] }],
    excludeChannels: [0, 2],
    blendClippedElements: false,
    knockout: 'shallow',
  })
  act(d, { op: 'pattern', action: 'define', selection: { x: 0, y: 0, width: 12, height: 12 }, name: '斜纹' })
  act(d, { op: 'effect', id, kind: 'stroke', patternId: '@last', scale: 0.7 })
  act(d, { op: 'effect', id, kind: 'stroke', index: 1, color: '#ffee12' })
  act(d, { op: 'effect', id, kind: 'bevel', useTexture: true, textureDepth: -1.75, textureInvert: true })
  const other = act(d, { op: 'ellipse', x: 3, y: 4, width: 8, height: 8, color: '#0088ff' })
  act(d, { op: 'effect', id: other, kind: 'innerShadow', distance: 2 })
  const lib = stylesFromLayers(d, [locate(d, id).l, locate(d, other).l])
  return { bytes: writeASL(lib), lib, d, id }
}
test('ASL libraries preserve the identity pair, embedded Patt samples, blend ranges and suffix', () => {
  const { bytes } = fixture()
  const b = join([bytes, signature('8BIMphry'), be32(2), Uint8Array.of(1, 2)])
  const lib = readASL(b)
  assert.equal(lib.entries.length, 2)
  assert.equal(lib.entries[0].name, '覆盆子')
  assert.equal(lib.patterns.length, 1)
  assert.equal(lib.warnings.length, 1)
  assert.deepEqual(writeASL(lib), b)
  const one = subsetStyles(lib, [1])
  assert.equal(readASL(writeASL(one)).patterns.length, 0)
  const base = lib.entries[0]
  base.rename = '跨设备 / 图层'
  const renamed = readASL(writeASL(lib))
  assert.equal(renamed.entries[0].name, base.rename)
  assert.equal(renamed.entries[0].id, base.id)
  assert.deepEqual(renamed.entries[0].origin.body, base.origin.body)
  assert.deepEqual(renamed.entries[0].blend.excludeChannels, [0, 2])
  assert.equal(sampleStyle(lib, 0).canvas.width, 180)
})
test('applying layered ASL shares immutable pattern assets but subsequent edits remain independent', () => {
  const lib = readASL(fixture().bytes)
  const d = createDocument(40, 31, '#000000')
  const a = act(d, { op: 'layer' }),
    b = act(d, { op: 'layer' })
  const prev = snapshot(d)
  act(d, { op: 'layerStyle', action: 'apply', ids: [a, b], library: lib, index: 0 })
  act(d, { op: 'effect', kind: 'bevel', id: b, textureDepth: 2 })
  act(d, { op: 'effect', kind: 'stroke', id: b, index: 1, moveTo: 0 })
  const q = verifySaved(d, saveDocument(d))
  assert.equal(q.patterns.length, 1)
  assert.equal(locate(prev, a).l.effects, undefined)
  assert.equal(locate(q, a).l.effects.bevel.textureDepth, -1.75)
  assert.equal(locate(q, b).l.effects.bevel.textureDepth, 2)
  assert.equal(locate(q, a).l.effects.stroke[0].pattern.id, q.patterns[0].id)
  assert.equal(locate(q, b).l.effects.stroke[1].pattern.id, q.patterns[0].id)
  for (const id of [a, b]) {
    const l = locate(q, id).l
    assert.equal(l.blendMode, 'multiply')
    assert.equal(l.blendClippendElements, false)
    assert.equal(l.knockoutDepth, 1)
    assert.deepEqual(l.channelBlendingRestrictions, [0, 2])
    assert.deepEqual(l.blendingRanges.ranges[2].destRange, [0, 10, 240, 250])
  }
  act(q, { op: 'effect', kind: 'bevel', id: b, reset: true })
  const restored = locate(verifySaved(q, saveDocument(q)), b).l.effects.bevel
  assert.equal(restored.useTexture, false)
  assert.equal(restored.pattern, undefined)
})
test('cross-document style clipboard brings its patterns and preserves destination blending', () => {
  const { d, id } = fixture()
  const q = createDocument(50, 50, '#aabbcc')
  const target = act(q, { op: 'layer' })
  copyStyle(d, locate(d, id).l)
  act(q, pasteStyle([target]))
  const saved = verifySaved(q, saveDocument(q))
  assert.equal(saved.patterns[0].id, d.patterns[0].id)
  assert.equal(locate(saved, target).l.blendMode, 'normal')
  assert.equal(locate(saved, target).l.effects.bevel.textureInvert, true)
  assert.equal(locate(saved, target).l.effects.stroke.length, 2)
  const presets = builtinStyles()
  assert.equal(presets.entries.length, 12)
  for (const i of presets.entries.keys()) assert(sampleStyle(presets, i).canvas)
})
test('an invalid preset is preserved as data only, and pattern identifier conflicts fail without side effects', () => {
  const { bytes } = fixture()
  const bad = bytes.slice()
  const p = 16 + view(bad).getUint32(8) + 4
  const name = readDescriptor(bad, p)
  view(bad).setUint32(name.end, 17)
  const opaque = readASL(bad)
  assert.ok(opaque.entries[0].error)
  assert(!opaque.entries[1].error)
  assert.deepEqual(writeASL(opaque), bad)
  const d = createDocument(60, 40, '#000044')
  const id = act(d, { op: 'layer' })
  const lib = readASL(bytes)
  const item = makePattern(2, 2, new Uint8Array(16).fill(192), '同名标识', lib.patterns[0].pattern.id)
  addPatterns(d, [item])
  const before = d.layers
  const op = { op: 'layerStyle', action: 'apply', id }
  assert.throws(() => act(d, { ...op, library: opaque }), /无法解析/)
  assert.throws(() => act(d, { ...op, library: lib }), /冲突/)
  assert.equal(d.layers, before)
  assert.equal(d.patterns[0].name, '同名标识')
  for (const len of [0, 12, p, p + 24, bytes.length - 6]) assert.throws(() => readASL(bytes.subarray(0, len)))
  const truncated = bytes.slice()
  view(truncated).setUint32(8, 0xffffffe0)
  assert.throws(() => readASL(truncated))
})
