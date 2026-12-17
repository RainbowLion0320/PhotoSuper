import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as edit,
  openDocument,
  snapshot,
  saveDocument,
  flatten,
  inspectDocument,
} from '../core/document.js'
import { fields, assembleTiff, readTiffIndex, pageList } from '../core/tiff-ifd.js'
import { readTiffSamples } from '../core/tiff-samples.js'
import { saveTiff, tiffBook, checkedTiff } from '../core/tiff-write.js'
import { tiffLayerStream } from '../core/tiff-layers.js'
import { verifySaved } from '../core/audit.js'
import { plateSamples } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { decodeMaterial, openContents, updateContents } from '../core/smart-contents.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { makeTiffBook } from '../app/background-save.js'

function values(bytes) {
  const index = readTiffIndex(bytes)
  return readTiffSamples(index, index.pages[0])
}
function rgb(width, height, samples, segment, little = false) {
  const dir = fields(little)
  for (const [tag, value] of [
    [256, width],
    [257, height],
    [258, new Array(samples).fill(8)],
    [259, 1],
    [262, 2],
    [277, samples],
    [278, height],
  ])
    dir.ints(tag, value)
  dir.segments = [Uint8Array.from(segment)]
  return dir
}
function fixture(psb = false, depth = 8) {
  const d = createDocument(52, 30, null, { psb, depth, resolution: 300 })
  const box = { x: 2, y: 4, width: 28, height: 17 }
  const a = edit(d, { op: 'rect', ...box, color: '#632d7a' })
  const t = edit(d, { op: 'text', text: 'Aé字', size: 9, x: 4, y: 11, color: '#99ccef' })
  edit(d, { op: 'mask', id: t, ...box })
  edit(d, { op: 'set', id: t, clipping: true, opacity: 0.75 })
  edit(d, { op: 'group', ids: [a, t], name: 'Layout • 版式' })
  edit(d, { op: 'channel', action: 'add', kind: 'spot', color: '#7f99fa', value: 88, name: '专色 1' })
  edit(d, { op: 'channel', action: 'add', selection: box, name: '选区' })
  return verifySaved(d, saveDocument(d))
}
for (const depth of [8, 16, 32])
  test('TIFF retains full layers, spot and alpha samples at ' + depth + ' bits', () => {
    for (const psb of [false, true]) {
      const d = fixture(psb, depth)
      for (const byteOrder of ['big', 'little']) {
        for (const [i, compression] of ['zip', 'lzw', 'packbits', 'none'].entries()) {
          const separate = i < 2,
            tiles = i % 2 === 1
          const bytes = saveTiff(d, {
            byteOrder,
            compression,
            layout: separate ? 'planar' : 'chunky',
            ...(tiles ? { tileSize: 16 } : { rowsPerStrip: 13 }),
          })
          const index = readTiffIndex(bytes),
            page = index.pages[0]
          assert.equal(index.little, byteOrder === 'little')
          const st = tiffLayerStream(page.raw(37724))
          assert.equal(st.psb, psb)
          assert.equal(st.layer.key, depth === 8 ? 'Layr' : 'Lr' + depth)
          const out = openDocument(bytes)
          assert.equal(out.tiff.planar, separate)
          assert.equal(out.tiff.tiles, tiles)
          assert.equal(out.resolution, 300)
          assert.equal(saveTiff(out), bytes)
          assert.equal(out.psb, psb)
          assert.deepEqual(
            out.plates.map((x) => x.name),
            ['专色 1', '选区'],
          )
          for (const j of [0, 1]) assert.deepEqual(plateSamples(out, j), plateSamples(d, j))
          assert.equal(out.layers.at(-1).name, 'Layout • 版式')
          const t = flatten(out.layers).find((l) => l.type === 'text')
          assert.equal(t.clipping, true)
          assert.ok(t.mask)
          edit(out, { op: 'editText', id: t.id, text: '已更改' })
          const again = verifySaved(out, saveDocument(out))
          assert.ok(JSON.stringify(inspectDocument(again).layers).includes('已更改'))
          assert.notEqual(saveTiff(out), bytes)
        }
      }
    }
  })

test('TIFF normalizes associated alpha, preserves unseen straight colors and orients pixels exactly once', () => {
  const a = rgb(2, 1, 4, [30, 10, 0, 85, 1, 2, 3, 0])
  a.ints(338, 1)
  a.ints(274, 6)
  const bytes = assembleTiff([a]),
    p = values(bytes)
  assert.deepEqual([p.width, p.height], [1, 2])
  assert.deepEqual(
    p.colors.map((v) => Array.from(v)),
    [
      [90, 0],
      [30, 0],
      [0, 0],
    ],
  )
  const d = openDocument(bytes)
  assert.equal(d.tiff.alpha, 'associated')
  assert.equal(saveTiff(d), bytes)
  const normalized = values(saveTiff(d, { compression: 'lzw' }))
  assert.equal(normalized.orientation, 1)
  assert.deepEqual(normalized.colors, p.colors)
  assert.deepEqual(normalized.opacity, p.opacity)
  const b = rgb(2, 1, 4, [22, 177, 88, 0, 66, 122, 188, 1])
  b.ints(338, 2)
  const straight = assembleTiff([b])
  assert.deepEqual(
    values(saveTiff(openDocument(straight), { compression: 'zip' })).colors,
    values(straight).colors,
  )
})

test('New layers after opening flat TIFF are verified, flattening is explicit', () => {
  const d = openDocument(assembleTiff([rgb(2, 1, 3, [255, 99, 0, 125, 98, 61])]))
  assert.ok(d.flattened)
  edit(d, { op: 'layer', name: '恢复图层' })
  assert.equal(openDocument(saveTiff(d)).layers.length, 2)
  const packed = saveTiff(d, { layers: false })
  assert.equal(pageList(packed)[0].layered, false)
  assert.equal(openDocument(packed).layers.length, 1)
  assert.equal(d.layers.length, 2)
})

test('TIFF page selection differentiates original byte copy, page-only export and edited pages', async () => {
  const list = [
    { doc: createDocument(10, 5, '#fd3240'), name: '海报' },
    { doc: fixture(true, 16), name: 'Page two' },
  ]
  const { bytes } = await makeTiffBook(list, null, { byteOrder: 'little' })
  assert.deepEqual(
    pageList(bytes).map((p) => [p.page, p.name, p.width, p.height]),
    [
      [1, '海报', 10, 5],
      [2, 'Page two', 52, 30],
    ],
  )
  const page = openDocument(bytes, { page: 2 })
  assert.equal(page.tiff.pages, 2)
  assert.equal(saveTiff(page), bytes)
  const single = checkedTiff(page, {}, true)
  assert.equal(single.reopened.tiff.pages, 1)
  assert.equal(single.reopened.width, 52)
  edit(page, { op: 'layer', name: 'New' })
  assert.equal(pageList(saveTiff(page)).length, 1)
  assert.equal(pageList(bytes).length, 2)
  assert.throws(() => openDocument(bytes, { page: 3 }))
  assert.throws(() => tiffBook([]))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(makeTiffBook(list, controller.signal, {}), /取消/)
})

test('TIFF nested GPS and EXIF pointers relocate between byte orders, XMP stays exact', () => {
  const d = rgb(1, 1, 3, [12, 51, 74], true)
  const gps = fields(true),
    exif = fields(true)
  gps.ascii(1, 'N')
  gps.ratio(6, 182.625)
  exif.ascii(36867, '2001:01:01 00:00:00')
  d.add(34853, gps)
  d.add(34665, exif)
  d.ascii(315, 'Author')
  const packet = new TextEncoder().encode('<x:xmpmeta>摄影</x:xmpmeta>')
  d.field(700, 1, packet)
  const src = assembleTiff([d], true)
  const doc = openDocument(src)
  const bytes = saveTiff(doc, { byteOrder: 'big' })
  const index = readTiffIndex(bytes),
    out = index.pages[0]
  assert.equal(index.little, false)
  assert.deepEqual(out.raw(700), packet)
  assert.equal(out.text(315), 'Author')
  assert.equal(index.directory(out.num(34853)).num(6), 182.625)
  assert.equal(index.directory(out.num(34665)).text(36867), '2001:01:01 00:00:00')
  assert.equal(saveTiff(doc), src)
})

test('Editing a layered TIFF smart object writes the edited native asset, with its original extension', async () => {
  const bytes = saveTiff(fixture(), { byteOrder: 'little' })
  const d = createDocument(80, 40)
  const id = edit(d, { op: 'placeSmart', ...(await decodeMaterial(bytes, 'proof.tiff')), x: 2, y: 1 })
  const read = async (x) =>
    openContents(
      x,
      x.layers.find((l) => l.id === id),
    )
  const child = await read(d)
  assert.equal(child.doc.tiff.layered, true)
  edit(child.doc, { op: 'layer', name: '更新版' })
  edit(d, updateContents(id, child.doc, child.file))
  const parent = verifySaved(d, saveDocument(d))
  const again = await read(parent)
  assert.equal(again.name, 'proof.tiff')
  assert.ok(again.doc.layers.some((l) => l.name === '更新版'))
  assert.equal(again.doc.plates[0].name, '专色 1')
  assert.equal(again.doc.tiff.pages, 1)
  const multi = openDocument(tiffBook([{ doc: child.doc }, { doc: child.doc }]))
  edit(multi, { op: 'layer' })
  assert.throws(() => updateContents(id, multi, child.file), /多页 TIFF/)
})

test('TIFF InkSet=2 maps coverage to native printing plates and round-trips Unicode names', () => {
  const data = rgb(2, 1, 3, [255, 0, 63, 67, 88, 93])
  data.ints(262, 5)
  data.ints(332, 2)
  data.ints(334, 2)
  data.ascii(333, 'Blue\0Gold')
  data.ints(338, 0)
  const d = openDocument(assembleTiff([data]))
  assert.equal(d.mode, 'Multichannel')
  assert.deepEqual(
    d.plates.map((p) => p.name),
    ['Blue', 'Gold', 'Alpha 1'],
  )
  assert.deepEqual([...plateSamples(d, 0)], [0, 188])
  assert.deepEqual([...plateSamples(d, 2)], [63, 93])
  const original = new Uint8Array(d.original)
  const out = openDocument(saveTiff(d, { compression: 'packbits' }))
  assert.deepEqual(d.original, original)
  assert.deepEqual([...plateSamples(out, 1)], [255, 167])
  assert.equal(out.plates[2].kind, 'protected')
  const m = createDocument(16, 15, '#dd5773', { depth: 16 })
  edit(m, { op: 'convertMode', mode: 'Multichannel', flatten: true })
  const f = openDocument(saveTiff(m))
  assert.deepEqual(
    f.plates.map((p) => p.name),
    ['青', '洋红', '黄'],
  )
  assert.equal(f.depth, 16)
  assert.deepEqual(f.tiff.inks, ['Ink 1', 'Ink 2', 'Ink 3'])
  const duotone = createDocument(8, 9, '#445566')
  edit(duotone, { op: 'convertMode', mode: 'Duotone', flatten: true })
  assert.throws(() => saveTiff(duotone), /双色调/)
  assert.equal(duotone.mode, 'Duotone')
  edit(duotone, { op: 'convertMode', mode: 'Multichannel', flatten: true })
  assert.equal(openDocument(saveTiff(duotone)).mode, 'Multichannel')
})

test('TIFF validation rejects invalid offsets, page cycles, unknown streams and inconsistent encodings', () => {
  const d = fixture()
  const bytes = saveTiff(d)
  const change = (fn) => {
    const data = bytes.slice()
    const page = readTiffIndex(data).pages[0]
    fn(new DataView(data.buffer), page)
    return data
  }
  assert.throws(() => openDocument(change((v) => v.setUint32(4, 0x7fffffff))), /目录/)
  assert.throws(() => openDocument(change((v, p) => v.setUint32(10 + p.tags.size * 12, 8))), /循环|重复/)
  assert.throws(
    () => openDocument(change((v, p) => v.setUint32(p.tags.get(273).offset, v.byteLength + 1))),
    /越界/,
  )
  assert.throws(() => openDocument(change((v, p) => v.setUint8(p.tags.get(37724).offset, 0))), /签名/)
  assert.throws(() => openDocument(change((v, p) => v.setUint16(p.tags.get(274).offset, 9))), /方向/)
  const raw = rgb(1, 1, 3, [0, 0, 0])
  raw.field(50706, 1, Uint8Array.of(1, 5, 0, 0))
  assert.throws(() => openDocument(assembleTiff([raw])), /DNG/)
  assert.throws(() => saveTiff(d, { compression: 'JPEG' }), /压缩/)
  assert.throws(() => saveTiff(d, { tileSize: 64, rowsPerStrip: 5 }), /条带/)
  assert.equal(scanPSD(d.original).depth, 8)
})

const root = process.env.PHOTOSUPER_TIFF_FIXTURES
if (root)
  test('Independent baseline, BigTIFF, Adobe layer data, LZW, PackBits, Deflate, JPEG and orientation fixtures', async () => {
    const inputs = JSON.parse(readFileSync(join(root, 'fixtures.json')))
    assert.ok(inputs.length >= 69)
    const dst = process.env.PHOTOSUPER_TIFF_OUTPUT
    if (dst) mkdirSync(dst, { recursive: true })
    const list = []
    for (const [i, item] of inputs.entries()) {
      const { name } = item
      assert.match(name, /^[a-z0-9-]+\.tif$/)
      const data = readFileSync(join(root, name))
      const p = values(data)
      assert.deepEqual([p.height, p.width, p.samples], item.shape, name)
      const planes = [...p.colors, p.opacity, ...p.extras].filter(Boolean)
      assert.deepEqual(
        planes.map((a) => createHash('sha256').update(a).digest('hex')),
        item.hashes,
        name,
      )
      const d = openDocument(data)
      assert.equal(saveTiff(d), data)
      assert.ok(d.compatibility.editable, name)
      if (name.startsWith('layers')) {
        edit(d, { op: 'set', id: d.layers[1].id, name: '照片 é' })
        list.push({ doc: snapshot(d), name })
      }
      const bytes = saveTiff(d, {
        compression: ['lzw', 'zip', 'none', 'packbits'][i % 4],
        byteOrder: d.tiff.littleEndian ? 'big' : 'little',
        layout: d.tiff.planar ? 'chunky' : 'planar',
        ...(d.tiff.tiles ? { rowsPerStrip: 16 } : { tileSize: 32 }),
      })
      if (name.startsWith('layers')) {
        assert.deepEqual(values(bytes).colors, p.colors)
        const { payload } = await packDocument(d, undefined, undefined, true)
        const clone = unpackDocument(structuredClone(payload))
        assert.deepEqual(values(saveTiff(clone)).colors, p.colors)
      }
      if (dst) writeFileSync(join(dst, name), bytes, { flag: 'wx' })
      if (!d.fixedChannels) edit(d, { op: 'set', id: d.layers.at(-1).id, name: 'Edited' })
      verifySaved(d, saveDocument(d))
    }
    assert.equal(list.length, 6)
    if (dst) writeFileSync(join(dst, 'pages.tif'), tiffBook(list), { flag: 'wx' })
    assert.equal(openDocument(readFileSync(join(root, 'jpeg.tif'))).width, 51)
    const pages = readFileSync(join(root, 'pages.tif'))
    assert.deepEqual(
      pageList(pages).map((p) => p.width),
      [23, 24, 17],
    )
    assert.equal(openDocument(pages, { page: 3 }).tiff.name, 'Page 3')
  })
