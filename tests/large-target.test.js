import test from 'node:test'
import assert from 'node:assert/strict'
import { deflate } from 'pako'
import '../cli/engine.js'
import { createDocument, saveDocument, openDocument, applyOperation as edit } from '../core/document.js'
import { byteSource } from '../core/large-source.js'
import { largeIndex } from '../core/large-index.js'
import { readWindow } from '../core/large-window.js'
import { returnWindow } from '../core/large-edit.js'
import { targetPermission } from '../core/large-target.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { layerBytes } from '../core/pixel-preservation.js'
import { be16, be32, signature } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { photoshopWord } from '../core/precision-word.js'
const region = { x: 9, y: 7, width: 16, height: 15 }
const op = { op: 'rect', x: 1, y: 2, width: 7, height: 6, color: '#000000' }
async function setup(mode = 'RGB', depth = 8, psb = false, settings = {}) {
  const d = createDocument(130, 90, '#192630', { mode, depth, psb })
  const id = edit(d, { op: 'rect', x: 34, y: 14, width: 72, height: 65, color: '#e6ab87', name: 'Tile' })
  edit(d, { op: 'mask', id, x: 40, y: 18, width: 58, height: 42 })
  if (settings.group) edit(d, { op: 'group', ids: [id], name: 'Cards' })
  if (settings.extra)
    edit(d, { op: 'channel', action: 'add', name: 'Varnish', kind: 'spot', color: '#229966', value: 64 })
  Object.assign(d.layers.at(-1), settings.attrs)
  const src = saveDocument(d)
  const index = await largeIndex(byteSource(src))
  return { src, index, layer: index.records.find((r) => r.name === 'Tile').index }
}
async function write(index, select, operation = op, box = region) {
  const w = await readWindow(index, { ...select, region: box })
  const d = openDocument(w.bytes)
  if (operation) edit(d, operation)
  const result = await returnWindow(index, w, d)
  return { ...result, bytes: await result.output.read(0, result.output.size) }
}
const raw = (src, c) => src.subarray(c.start, c.end)
function untouched(original, bytes, record, ids) {
  const a = scanPSD(original),
    b = scanPSD(bytes)
  assert.equal(a.records.length, b.records.length)
  for (const [i, r] of a.records.entries()) {
    const t = b.records[i]
    assert.equal(r.name, t.name)
    assert.equal(r.id, t.id)
    assert.deepEqual(original.subarray(r.blend, r.end), bytes.subarray(t.blend, t.end))
    for (const [k, c] of r.channels.entries()) {
      if (i === record && ids.includes(c.id)) continue
      assert.deepEqual(raw(original, c), raw(bytes, t.channels[k]))
    }
  }
  assert.deepEqual(
    original.subarray(a.globalTags, a.active?.start ?? a.composite),
    bytes.subarray(b.globalTags, b.active?.start ?? b.composite),
  )
}
function affected(a, b, width, origin) {
  const coordinates = []
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) coordinates.push([i % width, Math.floor(i / width)])
  assert.deepEqual(
    coordinates,
    Array.from({ length: 42 }, (_, i) => [origin[0] + (i % 7), origin[1] + Math.floor(i / 7)]),
  )
}
test('PSD/PSB update native color, opacity, user mask or a single channel without modifying any neighbor', async () => {
  for (const [mode, depth] of [
    ['RGB', 8],
    ['RGB', 16],
    ['RGB', 32],
    ['Lab', 8],
    ['Lab', 16],
    ['CMYK', 8],
    ['CMYK', 16],
    ['Grayscale', 8],
    ['Grayscale', 16],
  ]) {
    for (const psb of [false, true]) {
      const { src, index, layer } = await setup(mode, depth, psb)
      const first = scanPSD(src)
      const n = { RGB: 3, Lab: 3, CMYK: 4, Grayscale: 1 }[mode]
      for (const [select, ids, kind, point] of [
        [{ layer }, Array.from({ length: n }, (_, i) => i), 'layer', [44, 23]],
        [{ layer, mask: 'user' }, [-2], 'mask', [50, 27]],
        [{ layer, channel: 0 }, [0], 'layerChannel', [44, 23]],
        [{ layer, channel: -1 }, [-1], 'layerChannel', [44, 23]],
      ]) {
        const result = await write(index, select)
        assert.equal(result.kind, kind)
        assert.equal(result.changed, 42)
        assert.equal(result.added, 0)
        assert.equal(result.mergedPixels, 42)
        const { bytes } = result
        untouched(src, bytes, layer, ids)
        const re = scanPSD(bytes)
        const component = kind === 'layer' && mode === 'CMYK' ? 3 : 0
        affected(originalPlane(src, first, component), originalPlane(bytes, re, component), 130, point)
        assert.equal(openDocument(bytes).layers[1].name, 'Tile')
      }
      assert.deepEqual((await write(index, { layer }, null)).bytes, src)
    }
  }
})
test('mask and layer positions remain independent. Hidden edits leave the composite untouched', async () => {
  for (const group of [false, true]) {
    const { src, index, layer } = await setup('RGB', 16, true, { group, attrs: { hidden: true } })
    const result = await write(index, { layer, mask: 'user' })
    assert.equal(result.mergedPixels, 0)
    assert.equal(result.changed, 42)
    assert.deepEqual(result.bytes.subarray(result.index.composite), src.subarray(index.composite))
    untouched(src, result.bytes, layer, [-2])
  }
  const { index, layer } = await setup('RGB', 8, false, { group: true })
  const visible = await write(index, { layer })
  assert.equal(visible.mergedPixels, 42)
})
test('protect cached layers, locked ancestors and incompatible original composites', async () => {
  const d = createDocument(130, 90, '#1f3254')
  edit(d, { op: 'text', x: 9, y: 60, text: 'Protected', size: 20 })
  const letters = await largeIndex(byteSource(saveDocument(d)))
  assert.throws(() => targetPermission(letters, { layer: 1 }), /缓存受保护/)
  for (const [group, flags] of [
    [true, { all: true }],
    [false, { composite: true }],
    [false, { transparency: true }],
  ]) {
    const { index, layer } = await setup('RGB', 8, true, { group, attrs: { protected: flags } })
    assert.throws(() => targetPermission(index, { layer, channel: -1 }), /锁定/)
  }
  const { src, index, layer } = await setup()
  const header = src.subarray(0, index.composite)
  const bad = await largeIndex(
    byteSource(join([header, be16(0), new Uint8Array(index.width * index.height * index.channels)])),
  )
  await assert.rejects(write(bad, { layer }), /原始合成图/)
  const thumb = await readWindow(index, { layer, maxSize: 9 })
  await assert.rejects(returnWindow(index, thumb, openDocument(thumb.bytes)), /原分辨率/)
})
test('native 16-bit display paint is stable and raw spot-channel edits preserve every layer byte', async () => {
  const { src, index, layer } = await setup('RGB', 16, true, { extra: true })
  const paint = await write(index, { layer }, { ...op, color: '#8aefbb' })
  const record = paint.index.records[layer]
  const c = record.channels.find((c) => c.id === 0)
  const pixels = layerBytes(paint.bytes, c, 72, 65, 16, true)
  assert.equal(
    new DataView(pixels.buffer, pixels.byteOffset).getUint16(2 * (9 * 72 + 10)),
    photoshopWord(138 * 257),
  )
  const channel = index.channels - 1
  const spot = await write(index, { channel })
  assert.equal(spot.kind, 'channel')
  assert.equal(spot.mergedPixels, 0)
  assert.deepEqual(spot.bytes.subarray(0, index.composite), src.subarray(0, index.composite))
  for (let i = 0; i < channel; i++)
    assert.deepEqual(originalPlane(src, scanPSD(src), i), originalPlane(spot.bytes, scanPSD(spot.bytes), i))
  affected(
    originalPlane(src, scanPSD(src), channel),
    originalPlane(spot.bytes, scanPSD(spot.bytes), channel),
    130,
    [10, 9],
  )
  assert.throws(() => targetPermission(index, { channel: 0 }), /分层稿/)
})
test('selecting one channel in a flat ZIP stream retains every other plane', async () => {
  const w = 59,
    h = 35
  const rgb = Uint8Array.from({ length: w * h * 3 }, (_, i) => 17 + (i % 220))
  const src = join([
    signature('8BPS'),
    be16(1),
    new Uint8Array(6),
    be16(3),
    be32(h),
    be32(w),
    be16(8),
    be16(3),
    new Uint8Array(12),
    be16(2),
    deflate(rgb),
  ])
  const index = await largeIndex(byteSource(src))
  const { bytes } = await write(index, { channel: 1 })
  for (let i = 0; i < 3; i++) {
    const a = originalPlane(src, scanPSD(src), i),
      b = originalPlane(bytes, scanPSD(bytes), i)
    if (i === 1) affected(a, b, w, [10, 9])
    else assert.deepEqual(a, b)
  }
})
