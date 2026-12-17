import test from 'node:test'
import assert from 'node:assert/strict'
import { pressCard } from './jpeg-fixture.js'
import { inkCard } from './ink-fixture.js'
import { createDocument, applyOperation as edit, openDocument, saveDocument } from '../core/document.js'
import { checkedTiff, saveTiff } from '../core/tiff-write.js'
import { readTiffIndex } from '../core/tiff-ifd.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { layerComposite } from '../core/tiff-jpeg.js'

const photo = { compression: 'jpeg', quality: 97 }
const plane = (bytes, index) => originalPlane(bytes, scanPSD(bytes), index)

test('JPEG strips and partial tiles preserve ink, ICC and vector paths inside layered TIFF', () => {
  const doc = pressCard(8, 173, 107)
  const original = saveDocument(doc)
  for (const layout of [
    { tileSize: 64 },
    { rowsPerStrip: 32 },
    { rowsPerStrip: 2048, byteOrder: 'little' },
  ]) {
    const { bytes, reopened: d } = checkedTiff(doc, { ...photo, ...layout })
    const page = readTiffIndex(bytes).pages[0]
    assert.equal(page.num(259), 7)
    assert.equal(page.num(262), 5)
    assert.equal(page.num(317, 1), 1)
    assert.equal(d.tiff.composite, 'layers')
    assert.equal(d.mode, 'CMYK')
    assert.deepEqual(d.profile.bytes, doc.profile.bytes)
    assert.equal(d.resolution, 300)
    assert.deepEqual(
      d.savedPaths.map((x) => x.name),
      ['裁切', '产品'],
    )
    assert.equal(d.clippingPath.name, '裁切')
    assert.deepEqual(saveTiff(d), bytes)
    const after = saveDocument(d)
    for (let c = 0; c < 4; c++) assert.deepEqual(plane(after, c), plane(original, c))
    edit(d, { op: 'set', id: d.layers[0].id, name: '修订' })
    const lossless = openDocument(saveTiff(d))
    assert.equal(lossless.layers[0].name, '修订')
    assert.equal(lossless.tiff.compression, 8)
  }
})

test('An unrelated JPEG print page cannot replace or silently recompose the layer data', () => {
  const black = saveTiff(createDocument(63, 23, '#000000'), photo)
  const white = saveTiff(createDocument(63, 23, '#ffffff'), photo)
  const page = readTiffIndex(black).pages[0],
    src = readTiffIndex(white).pages[0]
  assert.equal(page.num(279), src.num(279))
  black.set(white.subarray(src.num(273), src.num(273) + src.num(279)), page.num(273))
  const d = openDocument(black)
  assert.equal(d.tiff.composite, 'jpeg')
  assert.ok(d.compatibility.warnings.some((t) => t.includes('有损预览')))
  assert.ok(plane(d.original, 0).every((x) => x > 253))
  assert.equal(d.layers[0].canvas.getContext('2d').getImageData(5, 5, 1, 1).data[0], 0)
  assert.deepEqual(saveTiff(d), black)
  assert.equal(layerComposite(d, d.original), undefined)
  const broken = black.slice()
  broken.fill(0, page.num(273), page.num(273) + 8)
  assert.throws(() => openDocument(broken), /JPEG|图像|编码/)
})

test('Lossy TIFF cannot discard precision, spots or alpha by implicit conversion', () => {
  const a = createDocument(48, 24, '#ffffff')
  const b = createDocument(48, 24, '#ffffff')
  edit(b, { op: 'channel', action: 'add', kind: 'spot', color: '#7f99fa', value: 88, name: 'Varnish' })
  for (const d of [
    b,
    inkCard('Lab', 8, false, 48, 24),
    inkCard('CMYK', 16, false, 48, 24),
    inkCard('CMYK', 8, false, 48, 24, true),
  ])
    assert.throws(() => saveTiff(d, { ...photo, layers: false }), /JPEG TIFF/)
  for (const settings of [
    { layout: 'planar' },
    { rowsPerStrip: 11 },
    { quality: 101 },
    { quality: 0 },
    { quality: 1.5 },
  ])
    assert.throws(() => saveTiff(a, { ...photo, ...settings }))
  assert.throws(() => saveTiff(a, { compression: 'zip', quality: 95 }), /质量/)
  const { bytes, reopened } = checkedTiff(a, { ...photo, layers: false, tileSize: 16 })
  assert.equal(reopened.tiff.layered, false)
  assert.equal(reopened.tiff.photometric, 6)
  assert.equal(reopened.tiff.composite, undefined)
  assert.deepEqual(saveTiff(reopened), bytes)
})
