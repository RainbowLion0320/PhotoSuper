import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  openDocument,
  saveDocument,
  createDocument,
  applyOperation as edit,
  inspectDocument,
  renderDocument,
} from '../core/document.js'
import { originalPlane, plateSamples } from '../core/channels.js'
import { predictTiff } from '../core/tiff-compression.js'
import { copyPageGraphics } from '../core/pdf-preserve.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { openContents, sourceCanvas, updateContents, decodeMaterial } from '../core/smart-contents.js'
import { extractAsset } from '../core/linked-data.js'
import { pdfObjects } from '../core/pdf-objects.js'
import { pdfBook, checkedPdf, attachedSource } from '../core/pdf-write.js'
import { importPdf, readPdf, privatePages } from '../core/pdf-import.js'
import { pageNumbers, renderSize } from '../core/pdf-view.js'
import { pdfWriter } from '../core/pdf-writer.js'
import { originalPdf } from '../core/pdf-layers.js'
import { signature } from '../core/resources.js'

const bytes = (v) => Buffer.from(v)
function make(mode = 'RGB', depth = 8, w = 96, h = 80) {
  const d = createDocument(w, h, null, { mode, depth, resolution: 144 })
  edit(d, { op: 'rect', x: 7, y: 6, width: 42, height: 44, color: '#ee7722' })
  edit(d, { op: 'text', text: 'Proof', x: 9, y: 22, size: 14, color: '#123456' })
  return d
}
function compare(a, b) {
  const s = scanPSD(a),
    t = scanPSD(b)
  assert.equal(s.channels, t.channels)
  assert.equal(s.records.length, t.records.length)
  for (const [i, record] of s.records.entries()) {
    const next = t.records[i]
    for (const [start, end] of [
      ['start', 'end'],
      ['dataStart', 'dataEnd'],
    ]) {
      assert.deepEqual(
        bytes(a.subarray(record[start], record[end])),
        bytes(b.subarray(next[start], next[end])),
      )
    }
  }
  for (let i = 0; i < s.channels; i++) {
    assert.deepEqual(originalPlane(a, s, i), originalPlane(b, t, i), 'plane ' + i)
  }
}
test('Photoshop PDF preserves layer records, color planes, alpha, selection and spot planes', async () => {
  for (const mode of ['RGB', 'Lab', 'CMYK', 'Grayscale'])
    for (const depth of [8, 16]) {
      const d = make(mode, depth)
      edit(d, { op: 'channel', action: 'add', name: 'Selection', value: 180 })
      edit(d, { op: 'channel', action: 'add', name: '光油', kind: 'spot', value: 32, color: '#772251' })
      const source = saveDocument(d)
      const { bytes: b, reopened: q, pages } = checkedPdf(d, { spots: true, attach: true })
      assert.equal(pages[0].spotPlates, 1)
      assert.equal(inspectDocument(q).format, 'PDF')
      assert.equal(q.resolution, 144)
      assert.equal(q.pdf.spots, 1)
      assert.equal(q.layers.length, d.layers.length)
      assert.equal(q.layers.at(-1).text?.text, 'Proof')
      assert.deepEqual(checkedPdf(q).bytes, b)
      assert.deepEqual(saveDocument(await importPdf(b, 'a.pdf', { mode: 'attachment' })), source)
      compare(source, q.original)
      const pdf = pdfObjects(b)
      if (depth === 16)
        assert.equal(pdf.get(pdf.get(pdf.get(pdf.page(0).Resources).XObject).Im0).DecodeParms, undefined)
    }
})
test('native PDF spot channels follow numeric image order independently of the first image name', () => {
  for (const depth of [8, 16]) {
    const d = make('RGB', depth)
    for (let i = 0; i < 3; i++) {
      if (i === 1) edit(d, { op: 'channel', action: 'add', name: 'Selection', value: 198 })
      edit(d, { op: 'channel', action: 'add', kind: 'spot', name: 'Ink ' + i, value: 38 + i * 60 })
    }
    const output = bytes(checkedPdf(d, { spots: true }).bytes)
    const part = /\/SpotChannels <<\/N 3\/XObject <<\/Im1 (\d+ 0 R) \/Im2 (\d+ 0 R) \/Im3 (\d+ 0 R)>>/
    const raw = output.toString('latin1')
    assert.match(raw, part)
    // Move the start to Im8 and put the dictionary in lexical order.
    // Removing one optional space keeps the xref offsets exactly the same.
    const shifted = raw.replace(part, '/SpotChannels<</N 3/XObject <</Im10 $3 /Im8 $1 /Im9 $2>>')
    assert.equal(shifted.length, raw.length)
    const opened = openDocument(Buffer.from(shifted, 'latin1'))
    assert.deepEqual(
      opened.plates.map((p) => p.name),
      d.plates.map((p) => p.name),
    )
    for (let i = 0; i < 4; i++) assert.deepEqual(plateSamples(opened, i), plateSamples(d, i))
    for (const broken of [
      shifted.replace('/Im10 ', '/Im09 '),
      shifted.replace('/Im10 ', '/BG10 '),
      shifted.replace('/N 3/XObject', '/N 4/XObject'),
    ])
      assert.throws(() => openDocument(Buffer.from(broken, 'latin1')), /专色图像/)
  }
})
test('copying a 16-bit native page removes TIFF differencing without changing samples or operators', () => {
  const finish = (w, root, fields) => {
    const page = w.object('<</Parent ' + root + ' /Type/Page ' + fields + '>>')
    w.object('<</Type/Pages/Kids [' + page + ']/Count 1>>', root)
    return pdfObjects(w.finish(w.object('<</Type/Catalog/Pages ' + root + '>>'), w.object('<<>>')))
  }
  const src = pdfWriter(),
    root = src.reserve()
  const expected = Uint8Array.from({ length: 6 * 31 * 4 }, (_, i) => (i * 131 + i * i) % 256)
  const raw = expected.slice()
  predictTiff(raw, 2, 16, 3, 31, false, false)
  const ref = src.stream(
    '/Type /XObject/Subtype /Image/Width 31/Height 4/BitsPerComponent 16/ColorSpace /DeviceRGB/DecodeParms <</Predictor 2/Columns 31/Colors 3/BitsPerComponent 16>>',
    raw,
  )
  const content = signature('q 31 0 0 4 0 0 cm /Im1 Do Q')
  const pdf = finish(
    src,
    root,
    '/MediaBox [0 0 31 4]/Resources<</XObject<</Im1 ' + ref + '>>>>/Contents ' + src.stream('', content),
  )
  const w = pdfWriter(),
    id = w.reserve()
  const dest = finish(w, id, copyPageGraphics(w, { pdf, page: pdf.page(0) }).join(' '))
  const page = dest.page(0)
  const im = dest.get(dest.get(dest.get(page.Resources).XObject).Im1)
  assert.equal(im.DecodeParms, undefined)
  assert.equal(im.BitsPerComponent, 16)
  assert.deepEqual(bytes(dest.stream(im)), bytes(expected))
  assert.deepEqual(bytes(dest.stream(page.Contents)), bytes(content))
})
test('rename keeps the visible graph, including original JPEG, through a background copy', async () => {
  const d = make()
  const { bytes: b } = checkedPdf(d, { compression: 'jpeg' })
  const native = await importPdf(b, 'cover.pdf')
  const { payload } = await packDocument(native, undefined, undefined, true)
  const copy = unpackDocument(structuredClone(payload))
  assert.deepEqual(originalPdf(copy), b)
  const streams = (data) => {
    const p = pdfObjects(data),
      page = p.page(0),
      im = p.get(p.get(page.Resources).XObject).Im0
    return [p.stream(im, 10e6, true), p.stream(page.Contents, 10e6, true)]
  }
  edit(copy, { op: 'set', id: copy.layers.at(-1).id, name: '印刷 · 1' })
  assert.ok(!originalPdf(copy))
  const changed = checkedPdf(copy)
  assert.equal(changed.pages[0].pagePreserved, true)
  assert.equal(changed.reopened.layers.at(-1).name, '印刷 · 1')
  assert.deepEqual(streams(changed.bytes), streams(b))
  edit(copy, { op: 'rect', x: 0, y: 0, width: 30, height: 30, color: '#00af36' })
  assert.equal(checkedPdf(copy).pages[0].pagePreserved, false)
  assert.equal(checkedPdf(native, { preservePage: false }).pages[0].pagePreserved, false)
})
test('multipage originals require an explicit page export; print settings and outlines keep order', async () => {
  const docs = [make(), make('CMYK', 16, 120, 110)]
  const { bytes: b } = pdfBook(
    docs.map((doc, i) => ({ doc, name: '样稿 ' + i })),
    { layers: true, marks: true, bleed: 4, title: '核验' },
  )
  const info = privatePages(b)
  assert.equal(info.info(2).depth, 16)
  const d = await importPdf(b, 'book.pdf', { page: 2 })
  assert.equal(d.mode, 'CMYK')
  assert.equal(d.pdf.pages, 2)
  edit(d, { op: 'layer', name: 'Last' })
  assert.throws(() => checkedPdf(d), /当前页/)
  assert.equal(checkedPdf(d, {}, true).reopened.pdf.pages, 1)
  await assert.rejects(() => importPdf(b, 'book.pdf', { page: 2, resolution: 151 }), /栅格化/)
  await readPdf(b, async (r) => {
    assert.equal((await r.call('summary')).count, 2)
    assert.equal((await r.call('summary')).title, '核验')
    assert.deepEqual((await r.call('info', 1)).boxes.trim, [24, 24, 64, 56])
    const part = await r.call('render', { page: 2, box: 'trim', resolution: 144 })
    assert.deepEqual([part.width, part.height], [104, 94])
    assert.equal(await r.call('text', 2), '')
    await assert.rejects(() => r.call('info', 3), /页码/)
  })
  assert.throws(() => pdfBook([{ doc: docs[0] }], { bleed: 20 }), /尺寸/)
})
test('source-only attachment preserves PSB bytes, including HDR and hidden layers; invalid hashes are refused', async () => {
  const d = createDocument(48, 35, '#112233', { psb: true, depth: 32 })
  edit(d, { op: 'layer', name: 'Private' })
  edit(d, { op: 'set', id: d.layers.at(-1).id, visible: false })
  const psd = saveDocument(d)
  assert.throws(() => checkedPdf(d), /8 或 16/)
  const b = checkedPdf(d, { layers: false, attach: true }).bytes
  assert.deepEqual(bytes(attachedSource(pdfObjects(b), 1)), bytes(psd))
  assert.ok((await importPdf(b, 'proof.pdf')).psb)
  const bad = b.slice()
  const marker = bytes(bad).indexOf('/PhotoSuperHash (')
  assert.ok(marker > 0)
  bad[marker + 17] ^= 1
  assert.throws(() => attachedSource(pdfObjects(bad), 1), /校验/)
  await assert.rejects(() => importPdf(bad, 'proof.pdf'), /校验/)
  const flat = pdfBook([{ doc: d }]).bytes
  assert.equal(privatePages(flat).info(1).attachment, false)
  assert.throws(() => openDocument(flat), /没有 Photoshop 图层/)
})
test('PDF pages as smart objects re-render, change pages and retain original bytes and geometry', async () => {
  const b = pdfBook([{ doc: make() }, { doc: make('RGB', 8, 82, 40) }], { marks: true }).bytes
  for (const box of ['media', 'crop', 'trim', 'art', 'bleed', 'bounding']) {
    const smart = await importPdf(b, 'source.ai', { mode: 'smart', page: 1, box })
    const d = verifySaved(smart, saveDocument(smart))
    const layer = d.layers[0]
    const transform = [...layer.placedLayer.transform]
    assert.equal(inspectDocument(d).layers[0].smart.pdf.box, box)
    assert.equal((await sourceCanvas(d, layer)).width, d.width)
    const material = await decodeMaterial(b, 'second.ai', null, { page: 2, box: 'art' })
    edit(d, { op: 'replaceSmart', id: layer.id, ...material })
    const out = verifySaved(d, saveDocument(d))
    assert.deepEqual(out.layers[0].placedLayer.transform, transform)
    assert.deepEqual(bytes(extractAsset(out, out.layers[0]).data), bytes(b))
    const smartInfo = inspectDocument(out).layers[0].smart
    assert.deepEqual([smartInfo.pdf.page, smartInfo.pdf.pages, smartInfo.pdf.box], [2, 2, 'art'])
    assert.equal((await sourceCanvas(out, out.layers[0])).width, 82)
  }
  const page = await importPdf(b, 'placed.pdf', { mode: 'image', page: 2, image: 1 })
  assert.deepEqual([page.width, page.height], [82, 40])
  await assert.rejects(() => importPdf(b, 'placed.pdf', { mode: 'image', page: 2, image: 2 }), /图像编号/)
  const editable = await importPdf(checkedPdf(make()).bytes, 'cover.pdf', { mode: 'smart' })
  const id = editable.layers[0].id
  const inner = await openContents(editable, editable.layers[0])
  edit(inner.doc, { op: 'layer', name: 'Top' })
  edit(editable, updateContents(id, inner.doc, inner.file))
  const after = verifySaved(editable, saveDocument(editable))
  assert.equal((await openContents(after, after.layers[0])).doc.layers.at(-1).name, 'Top')
})
test('page range ordering, rotation, cropping, text and per-page limits', async () => {
  assert.deepEqual(pageNumbers('1,3-5，4、9–7', 10), [1, 3, 4, 5, 9, 8, 7])
  for (const invalid of ['0', '1-', '2-8', '1.2', '1-4000000']) assert.throws(() => pageNumbers(invalid, 5))
  const item = { boxes: { crop: [5, 8, 85, 48] }, rotation: 90 }
  assert.deepEqual(renderSize(item), { width: 80, height: 160, bounds: item.boxes.crop, resolution: 144 })
  assert.throws(() => renderSize(item, { width: 15000, height: 15000, constrain: false }), /4000/)
  const w = pdfWriter(),
    root = w.reserve()
  const font = w.object('<</Type /Font/Subtype /Type1/BaseFont /Helvetica>>')
  const content = w.stream('', signature('1 0 0 rg 2 2 12 14 re f BT /F 10 Tf 17 20 Td (Hello) Tj ET'))
  const page = w.object(
    `<</Parent ${root} /Type/Page/MediaBox [0 0 100 50]/Rotate 90/Resources<</Font<</F ${font}>>>>/Contents ${content}>>`,
  )
  w.object(`<</Type /Pages/Kids [${page}]/Count 1>>`, root)
  const b = w.finish(w.object(`<</Type/Catalog/Pages ${root}>>`), w.object('<<>>'))
  await readPdf(b, async (r) => {
    assert.equal(await r.call('text', 1), 'Hello')
    assert.equal((await r.call('info', 1)).rotation, 90)
  })
  const rgb = await importPdf(b, 'vector.ai', { mode: 'page', white: true })
  assert.deepEqual([rgb.width, rgb.height], [100, 200])
  const im = renderDocument(rgb).getContext('2d').getImageData(0, 0, 100, 200)
  assert.ok(im.data.every((x, i) => i % 4 !== 3 || x === 255))
  assert.ok(im.data.some((x, i) => i % 4 === 0 && x === 255 && im.data[i + 1] === 0))
  const broken = b.slice(0, -48)
  assert.throws(() => pdfObjects(broken))
  const invalid = bytes(b).toString('latin1').replace('/Count 1', '/Count 0')
  assert.throws(() => pdfObjects(Buffer.from(invalid, 'latin1')))
})
