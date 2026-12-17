import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas, writePsdUint8Array } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import { deflate } from 'pako'
import {
  createDocument,
  openDocument,
  saveDocument,
  renderDocument,
  applyOperation as apply,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { layerBytes } from '../core/pixel-preservation.js'
import { attachData, nativeData } from '../core/precision.js'
import { plateSamples, originalPlane } from '../core/channels.js'
import { readPlane, planeBytes, concatBytes, inflateBounded, undoPrediction } from '../core/channel-bytes.js'
import { be16 } from '../core/resources.js'
const reload = (d) => verifySaved(d, saveDocument(d))
const colorAt = (c, x = 0, y = 0) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const rect = { op: 'rect', x: 0, y: 0, width: 2, height: 2, color: '#aabbcc' }
initializeCanvas(createCanvas)
test('PSD and PSB retain version, physical size, mode, layer names, opacity and native samples', () => {
  for (const psb of [false, true])
    for (const mode of ['RGB', 'Lab', 'CMYK', 'Grayscale'])
      for (const depth of [8, 16, 32]) {
        if (['Lab', 'CMYK'].includes(mode) && depth === 32) continue
        const doc = createDocument(11, 13, null, { mode, depth, psb, resolution: 300 })
        apply(doc, { ...rect, x: 2, y: 3 })
        const a = saveDocument(doc),
          d = verifySaved(doc, a)
        assert.equal(d.psb, psb)
        assert.equal(d.resolution, 300)
        assert.equal(scanPSD(a).active?.key, depth === 8 ? undefined : 'Lr' + depth)
        assert.equal(scanPSD(a).hasMergedAlpha, true)
        assert.strictEqual(saveDocument(d), a)
        apply(d, { op: 'set', id: 2, name: '颜色 🎨' })
        const b = saveDocument(d)
        assert.deepEqual(a.subarray(scanPSD(a).composite), b.subarray(scanPSD(b).composite))
        apply(d, { op: 'set', id: 2, opacity: 0.6 })
        const e = reload(d)
        assert.equal(e.layers[1].name, '颜色 🎨')
        assert.equal(e.layers[1].opacity, 0.6)
        assert.equal(e.depth, depth)
        assert.equal(e.mode, mode)
        const p = colorAt(renderDocument(e), 2, 3)
        assert.ok(Math.abs(p[3] - 153) <= 1, mode + ' ' + depth + ' ' + p)
        if (mode === 'RGB' || mode === 'Lab')
          for (let i = 0; i < 3; i++)
            assert.ok(Math.abs(p[i] - [170, 187, 204][i]) <= 4, mode + ' ' + depth + ' ' + p)
      }
})
test('merged RGB and gray store white at zero alpha, without changing the straight layer', () => {
  for (const psb of [false, true])
    for (const mode of ['RGB', 'Grayscale'])
      for (const depth of [8, 16, 32]) {
        const d = createDocument(12, 7, null, { mode, depth, psb })
        const canvas = d.layers[0].canvas
        const rgba = canvas.getContext('2d').createImageData(12, 7)
        for (let i = 0; i < rgba.data.length; i += 4) rgba.data.set([97, 97, 97, 0], i)
        attachData(canvas, rgba)
        apply(d, { ...rect, x: 3, y: 3, color: '#1a6c81' })
        const b = saveDocument(d),
          scan = scanPSD(b)
        const count = mode === 'RGB' ? 3 : 1
        const white = depth === 8 ? 255 : depth === 16 ? 65535 : 1
        for (let i = 0; i < count; i++) {
          const colors = originalPlane(b, scan, i)
          assert.equal(colors[0], white)
          assert.equal(colors[colors.length - 1], white)
        }
        assert.equal(originalPlane(b, scan, count)[0], 0)
        assert.deepEqual([...rgba.data.subarray(0, 4)], [97, 97, 97, 0])
        const reopened = verifySaved(d, b)
        assert.deepEqual(colorAt(renderDocument(reopened)), [0, 0, 0, 0])
        if (depth === 32 && mode === 'Grayscale') {
          const shade = (0.299 * 26 + 0.587 * 108 + 0.114 * 129) / 255
          const layer = nativeData(reopened.layers.at(-1).canvas)
          assert(Math.abs(layer.data[0] - shade ** 2.2) < 1e-7)
          assert(Math.abs(originalPlane(b, scan, 0)[39] - layer.data[0]) < 1e-7)
        }
      }
})
test('a regional edit keeps legacy deep RGB under fully transparent composite samples', () => {
  for (const depth of [16, 32]) {
    const values = depth === 16 ? [257, 1028, 4112, 0] : [0.02, 0.06, 0.99, 0]
    const a = new (depth === 16 ? Uint16Array : Float32Array)(Array.from({ length: 16 }, () => values).flat())
    const pixels = { data: a, width: 4, height: 4 }
    const bytes = writePsdUint8Array(
      {
        width: 4,
        height: 4,
        colorMode: 3,
        bitsPerChannel: depth,
        imageData: pixels,
        children: [{ id: 123, name: 'Old', imageData: pixels }],
      },
      { noBackground: true },
    )
    const d = openDocument(bytes)
    apply(d, { ...rect, x: 1, y: 1 })
    const after = saveDocument(d)
    for (let c = 0; c < 3; c++) {
      const before = originalPlane(bytes, scanPSD(bytes), c)
      const next = originalPlane(after, scanPSD(after), c)
      assert.equal(before[0], a[c])
      assert.equal(next[0], before[0])
      assert.equal(next[15], before[15])
      assert.notEqual(next[5], before[5])
    }
  }
})
test('local edits do not quantize untouched 16-bit details or HDR highlights and shadow samples', () => {
  for (const depth of [16, 32]) {
    const d = createDocument(4, 3, '#111111', { depth })
    const values = depth === 16 ? [158, 259, 511, 65535] : [-0.02, 1.7, 2.221, 1]
    const Type = depth === 16 ? Uint16Array : Float32Array
    const data = new Type(Array.from({ length: 12 }, () => values).flat())
    attachData(d.layers[0].canvas, { width: 4, height: 3, data })
    const source = reload(d)
    const prior = snapshot(source)
    apply(source, { op: 'fill', id: 1, selection: { x: 1, y: 1, width: 1, height: 1 }, color: '#00ff00' })
    const after = reload(source)
    assert.deepEqual(nativeData(prior.layers[0].canvas).data, data)
    const changed = nativeData(after.layers[0].canvas).data
    assert.deepEqual(changed.subarray(0, 20), data.subarray(0, 20))
    assert.deepEqual(changed.subarray(24), data.subarray(24))
    assert.deepEqual([...changed.subarray(20, 24)], [0, values[3], 0, values[3]])
    for (let c = 0; c < 3; c++) {
      const plane = originalPlane(after.original, scanPSD(after.original), c)
      assert.equal(plane[0], originalPlane(prior.original, scanPSD(prior.original), c)[0])
    }
  }
})
test('a one pixel paint preserves the real ink values in all four untouched process separations', () => {
  const raw = [190, 115, 142, 180].map((v, id) => ({
    id,
    compression: 0,
    data: Uint8Array.of(v, v + 1, v + 2, v + 3),
  }))
  const bytes = writePsdUint8Array({
    width: 2,
    height: 2,
    colorMode: 4,
    bitsPerChannel: 8,
    children: [
      {
        name: 'Ink',
        id: 4,
        left: 0,
        top: 0,
        right: 2,
        bottom: 2,
        rawData: { colorMode: 4, bitsPerChannel: 8, large: false, channels: raw },
      },
    ],
  })
  const d = openDocument(bytes)
  apply(d, { op: 'fill', color: '#ffffff', id: 4, selection: { x: 0, y: 0, width: 1, height: 1 } })
  const saved = saveDocument(d)
  verifySaved(d, saved)
  const r = scanPSD(saved).records[0]
  for (const prev of raw) {
    const c = r.channels.find((c) => c.id === prev.id)
    const next = layerBytes(saved, c, 2, 2, 8, false)
    assert.deepEqual([...next.slice(1)], [...prev.data.slice(1)])
  }
})
test('saved selection, spot ink, Unicode resources, channel painting, mask and undo preserve identities', () => {
  for (const opts of [{ depth: 8 }, { depth: 16, psb: true }, { depth: 32 }]) {
    const doc = createDocument(8, 5, null, opts)
    apply(doc, rect)
    apply(doc, {
      op: 'channel',
      action: 'add',
      name: '荧光 粉',
      kind: 'spot',
      opacity: 0.55,
      color: '#ff42a3',
      value: 11,
    })
    apply(doc, { op: 'channel', action: 'duplicate', index: 0, name: '选区', kind: 'protected' })
    const d = reload(doc)
    assert.equal(d.extraChannels, 2)
    assert.equal(d.plates[0].name, '荧光 粉')
    assert.equal(d.plates[0].color, '#ff42a3')
    assert.equal(d.plates[0].opacity, 0.55)
    assert.equal(d.plates[1].kind, 'protected')
    const prev = snapshot(d)
    apply(d, { op: 'channel', index: 1, action: 'invert' })
    apply(d, {
      op: 'channel',
      index: 1,
      action: 'fill',
      value: 0,
      selection: { x: 0, y: 1, width: 1, height: 2 },
    })
    apply(d, { op: 'channelToMask', id: 2, index: 1 })
    const changed = reload(d)
    assert.deepEqual(plateSamples(prev, 1), plateSamples(changed, 0))
    assert.notEqual(plateSamples(changed, 1)[0], plateSamples(changed, 0)[0])
    assert.equal(plateSamples(changed, 1)[8], 0)
    assert.equal(colorAt(changed.layers[1].mask.canvas, 0, 1)[0], 0)
    apply(changed, { op: 'channel', action: 'remove', index: 0 })
    assert.equal(reload(changed).plates[0].name, '选区')
    apply(changed, { op: 'channel', action: 'remove', index: 0 })
    const empty = reload(changed)
    assert.equal(empty.plates, undefined)
    assert.equal(scanPSD(empty.original).channels, 4)
  }
})
test('PackBits and ZIP selections survive changes in merged transparency, with bounded ZIP expansion', () => {
  const d = createDocument(8, 9, '#111111')
  apply(d, { op: 'channel', action: 'add', value: 42 })
  const original = saveDocument(d),
    scan = scanPSD(original)
  const joined = concatBytes([0, 1, 2, 3].map((i) => originalPlane(original, scan, i)))
  for (const compressed of [false, true]) {
    const b = compressed
      ? concatBytes([original.subarray(0, scan.composite), be16(2), deflate(joined)])
      : original
    const source = openDocument(b)
    apply(source, { op: 'set', id: 1, opacity: 0.5 })
    const other = reload(source)
    assert.equal(scanPSD(other.original).channels, 5)
    assert.equal(plateSamples(other, 0)[1], 42)
    assert.equal(colorAt(renderDocument(other))[3], 128)
  }
  assert.throws(() => inflateBounded(deflate(joined), 5), /超出/)
  assert.throws(() => inflateBounded(deflate(joined), joined.length + 1), /截断/)
  const p = new Uint16Array([32780, 32790, 0, 65535])
  assert.deepEqual(
    readPlane(
      undoPrediction(planeBytes(new Uint16Array([32780, 10, 0, 65535]), 16, 2, 2), 2, 2, 16),
      16,
      2,
      2,
    ),
    p,
  )
})
test('bitmap and indexed mode remain flat, including the original palette and packed row boundaries', () => {
  for (const indexed of [true, false]) {
    const canvas = createCanvas(11, 3),
      ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 11, 3)
    const palette = Array.from({ length: 256 }, (_, i) => ({ r: i, g: i, b: i }))
    const data = writePsdUint8Array({
      width: 11,
      height: 3,
      canvas,
      colorMode: indexed ? 2 : 0,
      palette: indexed ? palette : undefined,
    })
    const d = openDocument(data)
    assert.throws(() => apply(d, { op: 'layer' }), /颜色模式/)
    apply(d, { op: 'fill', id: 1, color: '#000000', selection: { x: 10, y: 1, width: 1, height: 1 } })
    const out = reload(d)
    assert.equal(scanPSD(out.original).records.length, 0)
    assert.equal(colorAt(renderDocument(out), 10, 1)[0], 0)
    assert.equal(colorAt(renderDocument(out), 9, 1)[0], 255)
    assert.equal(colorAt(renderDocument(out), 0, 2)[0], 255)
    assert.deepEqual(out.palette, d.palette)
  }
})
