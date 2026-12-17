import test from 'node:test'
import assert from 'node:assert/strict'
import { pressCard, orientation } from './jpeg-fixture.js'
import { inkCard } from './ink-fixture.js'
import { decodeJpeg, encodeJpeg } from '../core/jpeg-codec.js'
import {
  imageDocument,
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as edit,
} from '../core/document.js'
import { profileOf } from '../core/color-profile.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { embedProfile, imageProfile } from '../core/color-export.js'
import { jpegCanvas } from '../core/jpeg-input.js'
import { jpegOutput } from '../core/jpeg-output.js'
import { attachRasterInfo, readRasterInfo } from '../core/info-raster.js'
import { parseExif } from '../core/info-exif.js'
import { fileInfo } from '../core/file-info.js'
import { checkedEps } from '../core/eps-write.js'
import { checkedPdf } from '../core/pdf-write.js'
import { pdfObjects } from '../core/pdf-objects.js'

const document = (b) => attachRasterInfo(imageDocument(jpegCanvas(b)), b)
const reopen = (d) => openDocument(saveDocument(d))
const plane = (d, n) => originalPlane(d.original, scanPSD(d.original), n)
const paper = { colorSpace: 'document', quality: 100 }
const same = (a, b, eps = 0.0001) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b)

test('native JPEG 1, 3 and 4 channels, progressive scans, RGB and YCbCr sampling', () => {
  for (const n of [1, 3, 4]) {
    const width = 55,
      height = 29
    const data = Uint8Array.from({ length: width * height * n }, (_, i) => [47, 68, 182, 78][i % n])
    for (const opt of n === 3 ? [{}, { sampling: '422' }, { sampling: '420' }, { rgb: true }] : [{}]) {
      const encode = (progressive) =>
        encodeJpeg({ width, height, channels: n, data }, { quality: 97, ...opt, progressive })
      const p = decodeJpeg(encode(true)),
        q = decodeJpeg(encode(false))
      assert.deepEqual(
        [p.width, p.height, p.channels, p.progressive, q.progressive],
        [width, height, n, true, false],
      )
      assert.deepEqual(p.data, q.data)
      assert.ok(p.data.every((v, i) => Math.abs(v - data[i]) <= 2))
      if (n === 4) assert.equal(p.adobe, 0)
      if (opt.rgb) assert.equal(p.model, 2)
    }
  }
})
test('JPEG engine rejects truncated entropy, spoofed headers, oversized frames and invalid inputs, then recovers', () => {
  const f = { width: 2, height: 2, channels: 1, data: new Uint8Array(4) }
  const bytes = encodeJpeg(f)
  assert.throws(() => decodeJpeg(bytes.subarray(0, bytes.length - 2)), /JPEG/)
  assert.throws(() => decodeJpeg(bytes, 0, { width: 1, height: 1 }), /容器/)
  const altered = bytes.slice(),
    n = Buffer.from(bytes).indexOf(Buffer.from([255, 192]))
  assert.ok(n > 0)
  altered.fill(255, n + 5, n + 9)
  assert.throws(() => decodeJpeg(altered), /JPEG/)
  assert.throws(() => encodeJpeg({ ...f, data: new Uint16Array(4) }), /JPEG/)
  assert.throws(() => encodeJpeg(f, { sampling: '420' }), /抽样/)
  assert.throws(() => encodeJpeg(f, { quality: 0 }))
  assert.throws(() => embedProfile(bytes, profileOf('srgb')), /ICC/)
  assert.equal(decodeJpeg(bytes).data.length, 4)
})
test('CMYK JPEG transfers direct plates through edits and PSD/PSB without RGB separation', () => {
  const doc = pressCard()
  const { bytes } = jpegOutput(doc, { ...paper, paths: true, progressive: true, metadata: 'all' })
  const src = decodeJpeg(bytes)
  assert.equal(src.channels, 4)
  assert.equal(src.progressive, true)
  assert.equal(imageProfile(bytes).mode, 'CMYK')
  const d = document(bytes)
  assert.equal(d.mode, 'CMYK')
  assert.equal(d.resolution, 300)
  assert.equal(fileInfo(d).fields.title, '产品图 · 四色')
  assert.deepEqual(
    d.savedPaths.map((p) => p.name),
    ['裁切', '产品'],
  )
  assert.equal(d.clippingPath.name, '裁切')
  for (const psb of [false, true]) {
    const e = reopen({ ...d, psb })
    assert.equal(e.psb, psb)
    assert.equal(e.profile.mode, 'CMYK')
    assert.deepEqual(
      e.savedPaths.map((p) => p.name),
      ['裁切', '产品'],
    )
    assert.equal(e.clippingPath.name, '裁切')
    for (let c = 0; c < 4; c++) assert.ok(plane(e, c).every((v, i) => v === src.data[i * 4 + c]))
    edit(e, { op: 'select', kind: 'rectangle', x: 8, y: 12, width: 16, height: 20 })
    edit(e, { op: 'component', id: e.layers[0].id, action: 'invert', index: 3 })
    const back = reopen(e)
    for (let c = 0; c < 4; c++)
      assert.ok(
        plane(back, c).every((v, i) => {
          const x = i % src.width,
            y = Math.floor(i / src.width)
          return v === (src.data[i * 4 + c] ^ (c === 3 && x >= 8 && x < 24 && y >= 12 && y < 32 ? 255 : 0))
        }),
      )
  }
  const { bytes: clean } = jpegOutput(d, paper)
  assert.equal(readRasterInfo(clean).size, 0)
  assert.equal(document(clean).savedPaths?.length || 0, 0)
  const { bytes: small } = jpegOutput(d, { ...paper, width: d.width / 2, height: d.height / 2, paths: true })
  const copy = document(small)
  assert.equal(copy.mode, 'CMYK')
  same(copy.workPath.paths[0].knots[0].points[2], 35.5)
  same(copy.workPath.paths[0].knots[0].points[3], 6)
  const rgb = jpegOutput(d, { sampling: '420' })
  assert.equal(rgb.mode, 'RGB')
  assert.equal(imageProfile(rgb.bytes).mode, 'RGB')
  assert.equal(decodeJpeg(rgb.bytes).channels, 3)
})
test('all eight EXIF orientations transform pixels and vector geometry once and clear orientation on export', () => {
  const w = 144,
    h = 104
  const { bytes } = jpegOutput(pressCard(8, w, h), { ...paper, paths: true })
  const a = decodeJpeg(bytes)
  const points = (n, x, y, r, b) =>
    [null, [x, y], [r - x, y], [r - x, b - y], [x, b - y], [y, x], [b - y, x], [b - y, r - x], [y, r - x]][n]
  for (let n = 1; n <= 8; n++) {
    const doc = document(orientation(bytes, n))
    const copy = reopen(doc)
    const planes = [0, 1, 2, 3].map((i) => plane(copy, i))
    assert.deepEqual([copy.width, copy.height], n < 5 ? [w, h] : [h, w])
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [u, v] = points(n, x, y, w - 1, h - 1)
        for (let c = 0; c < 4; c++) assert.equal(planes[c][v * copy.width + u], a.data[(y * w + x) * 4 + c])
      }
    const [x, y] = points(n, 71, 12, w, h)
    same(doc.workPath.paths[0].knots[0].points[2], x)
    same(doc.workPath.paths[0].knots[0].points[3], y)
    const exported = jpegOutput(doc, { ...paper, metadata: 'all' })
    assert.equal(parseExif(readRasterInfo(exported.bytes).get(1058)).root.num(274), 1)
    const after = document(exported.bytes)
    assert.deepEqual([after.width, after.height], [copy.width, copy.height])
  }
})

test('JPEG compressed EPS and layered PDF keep the right CMYK ink polarity', () => {
  const d = inkCard('CMYK', 8, false, 96, 56)
  const base = reopen(d)
  for (const encoding of ['binary', 'hex', 'ascii85', 'jpeg']) {
    const { bytes } = checkedEps(d, { encoding, ...(encoding === 'jpeg' ? { quality: 100 } : {}) })
    assert.ok(Buffer.from(bytes).includes('/Decode [0 1 0 1 0 1 0 1]'))
    const doc = openDocument(bytes)
    assert.equal(doc.mode, 'CMYK')
    for (let i = 0; i < 4; i++) {
      const x = plane(doc, i),
        ref = plane(base, i)
      assert.ok(x.every((v, j) => Math.abs(v - ref[j]) <= (encoding === 'jpeg' ? 2 : 0)))
    }
  }
  const { bytes, reopened } = checkedPdf(d, { compression: 'jpeg', quality: 97 })
  const pdf = pdfObjects(bytes),
    page = pdf.page(0)
  const photo = pdf.get(pdf.get(pdf.get(page.PieceInfo).AdobePhotoshop).Private)
  const composite = pdf.get(photo.CompositeImage)
  assert.equal(composite.Filter, '/FlateDecode')
  const picture = pdf.get(pdf.get(pdf.get(page.Resources).XObject).Im0)
  assert.equal(picture.Filter, '/DCTDecode')
  assert.deepEqual(picture.Decode, [1, 0, 1, 0, 1, 0, 1, 0])
  for (let i = 0; i < 4; i++) assert.deepEqual(plane(reopened, i), plane(base, i))
  // Build a second legal variant with one JPEG shared between PieceInfo and
  // the page without changing the length, offsets or xref of any object.
  const table = Buffer.from(bytes).toString('latin1')
  const id = table.match(/\/Im0 (\d+) 0 R/)[1]
  const rewrite = table.replace(/\/CompositeImage (\d+) 0 R/, '/CompositeImage ' + id + ' 0 R')
  assert.equal(table.length, rewrite.length)
  const variant = openDocument(Buffer.from(rewrite, 'latin1'))
  const decoded = decodeJpeg(pdf.stream(picture, 1e6, true))
  assert.equal(variant.mode, 'CMYK')
  for (let i = 0; i < 4; i++) assert.ok(plane(variant, i).every((v, j) => v === decoded.data[4 * j + i]))
})
test('EPS reads the color Decode branch in preference to an Adobe gray fallback', () => {
  const raw = Buffer.from(
    '%!PS-Adobe-3.0 EPSF-3.0\r%%EndComments\r%ImageData: 2 1 8 4 1 2 2 "go"\r{/Decode [0 1 0 1 0 1 0 1] def}\r{/Decode [0 1] def} ifelse\rgo\r10ff 1234 9080 7060 0000\r',
  )
  const d = openDocument(raw)
  assert.deepEqual([...plane(d, 0)], [239, 0])
  assert.deepEqual([...plane(d, 3)], [143, 159])
})
test('JPEG color, scale, transparency and profile safeguards', () => {
  const gray = createDocument(32, 32, '#555555', { mode: 'Grayscale', depth: 16 })
  assert.equal(jpegOutput(gray, paper).mode, 'Grayscale')
  const cmyk = inkCard('CMYK', 16, false, 64, 32, true)
  const { bytes } = jpegOutput(cmyk, paper)
  assert.ok(
    decodeJpeg(bytes)
      .data.slice(0, 4)
      .every((v) => v >= 253),
  )
  assert.throws(() => jpegOutput(cmyk, { ...paper, sampling: '422' }), /抽样/)
  assert.throws(() => jpegOutput({ ...cmyk, profileIssue: 'bad' }, paper), /JPEG/)
  assert.throws(() => jpegOutput({ ...cmyk, mode: 'Lab' }, paper), /JPEG/)
  const d = pressCard(16)
  edit(d, { op: 'path', action: 'rename', index: 1, name: '📷' })
  assert.throws(() => jpegOutput(d, { ...paper, paths: true }), /路径名/)
  assert.equal(decodeJpeg(jpegOutput(d, { ...paper, width: 181, height: 67 }).bytes).width, 181)
})
