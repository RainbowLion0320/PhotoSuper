import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import '../cli/engine.js'
import { openDocument, createDocument, applyOperation as edit, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { descriptorField, patchDescriptor, readDescriptor, tagData } from '../core/descriptor-bytes.js'
import { scanPSD, replaceGlobalBlocks } from '../core/preserve.js'
import { parseEngine, writeEngine } from '../core/engine-source.js'
import { legacyTypeLayer, mergeTypeBlock } from '../core/type-record.js'
import { view, be32, resources, replaceResources } from '../core/resources.js'
import { frameResources } from '../core/frame-record.js'
import { pdfObjects } from '../core/pdf-objects.js'
import { pdfWriter } from '../core/pdf-writer.js'
import { documentData, storeDocumentData } from '../core/document-data.js'
import { readSamplers, writeSamplers } from '../core/count-record.js'
import { readCurveRecords, writeCurveRecords } from '../core/curve-record.js'
import { userMask } from '../core/user-mask.js'

const original = (name) => new Uint8Array(readFileSync(new URL('../validation/photoshop/cases/' + name, import.meta.url)))
const find = (doc, name) => flatten(doc.layers).find((l) => l.name === name)
const payload = (bytes, tag) => bytes.subarray(tag.data, tag.end)
function textLayers(bytes) {
  const scan = scanPSD(bytes)
  const global = payload(bytes, scan.globalBlocks.find((t) => t.key === 'Txt2'))
  const layers = scan.records.flatMap((r) => r.blocks.filter((t) => t.key === 'TySh')).map((tag) => {
    const ty = payload(bytes, tag)
    const index = readDescriptor(ty, 52).at('TextIndex')
    return { ty, index: view(index.payload) }
  })
  return { global, root: parseEngine(global), layers }
}
const path = { points: [0, 0, 40, -46, 76, -41, 121, 0, 121, 0, 169, 33, 210, 33, 250, 2] }
function shared() {
  const doc = createDocument(320, 192)
  const type = (text, extra) => edit(doc, {
    op: 'text', name: text, text, x: 16, y: 75, size: 22, font: 'ArialMT', color: '#224455', ...extra,
  })
  type('Curve', { path })
  type('Title', { y: 130 })
  return saveDocument(doc)
}
test('native partial Txt2 cache keeps a local TySh independent of an indexed path on edit and reopen', () => {
  const bytes = shared()
  const { root, layers, global } = textLayers(bytes)
  assert.deepEqual(layers.map((l) => l.index.getInt32(0)), [0, 1])
  assert.equal(root[1][1].length, 2)
  assert.match(Buffer.from(global).toString('latin1'), /\/1 22\.0\b/)
  // Photoshop can instantiate only the editor it touched. A -1 index points
  // to no story, even if the layer is not the first in the layer list.
  layers[1].index.setInt32(0, -1)
  const partial = {
    ...root,
    0: { ...root[0], 8: { ...root[0][8], 0: root[0][8][0].slice(0, 1) } },
    1: { ...root[1], 1: root[1][1].slice(0, 1) },
  }
  const tag = tagData('Txt2', writeEngine(partial, true), { global: true })
  const file = replaceGlobalBlocks(bytes, new Map([['Txt2', tag]]))
  const d = openDocument(file)
  assert.equal(d.textDocument.localCount, 1)
  assert.deepEqual(saveDocument(d), file)
  edit(d, { op: 'editText', id: find(d, 'Curve').id, text: 'Curve 校样' })
  const first = saveDocument(d)
  const next = verifySaved(d, first)
  const a = textLayers(first)
  assert.deepEqual(a.layers[1].ty, layers[1].ty)
  assert.equal(a.root[1][1][0][0][0], 'Curve 校样\r')
  assert.deepEqual(a.root[1][1][0][1][2].map((v) => ({ ...v })), [{ 99: '/PC', 5: 0 }])
  assert.deepEqual(a.root[0][8][0][0][0][1][0], path.points)
  edit(next, { op: 'editText', id: find(next, 'Title').id, text: 'Second' })
  const second = saveDocument(next)
  const b = textLayers(second)
  assert.equal(b.layers[1].index.getInt32(0), -1)
  assert.deepEqual(b.layers[0].ty, a.layers[0].ty)
  assert.equal(b.root[1][1].length, 1)
  const last = verifySaved(next, second)
  edit(last, { op: 'editText', id: find(last, 'Title').id, path })
  const moved = saveDocument(last)
  assert.deepEqual(textLayers(moved).layers.map((l) => l.index.getInt32(0)), [0, 1])
  assert.equal(verifySaved(last, moved).textDocument.frames.length, 2)
})

test('an edited local layer keeps its legacy flags except when converted to a live text path', () => {
  const { layers, global } = textLayers(shared())
  // Integer property 4 must survive Adobe without 16.16 scaling.
  assert.match(Buffer.from(global).toString('latin1'), /\/11 << \/4 -1 \/7 false/)
  const local = layers[1].ty
  const before = readDescriptor(local, 52)
  const oldText = descriptorField('oldText', 'bool', Uint8Array.of(1))
  const age = descriptorField('oldTextAge', 'enum',
    Buffer.concat([be32(10), Buffer.from('oldTextAge'), be32(4), Buffer.from('ate1')]))
  const extra = descriptorField('preserveMe', 'long', be32(93))
  for (const entries of [[['oldText', oldText]], [['oldTextAge', age]], [['oldText', oldText], ['oldTextAge', age]]]) {
    const old = Buffer.concat([local.subarray(0, 52),
      patchDescriptor(before, new Map([...entries, ['preserveMe', extra]])), local.subarray(before.end)])
    const block = { key: 'TySh', data: 0, end: old.length }
    assert.equal(legacyTypeLayer(old, { blocks: [block] }), true)
    for (const [i, { ty }] of layers.entries()) {
      const converted = i === 0
      const optical = mergeTypeBlock(old, block, ty, { data: 0, end: ty.length }, undefined, true)
      assert.equal(legacyTypeLayer(optical, { blocks: [{key:'TySh',data:12,end:optical.length}] }), false)
      assert.deepEqual(readDescriptor(optical, 64).at('preserveMe').bytes, extra)
      const newTag = mergeTypeBlock(old, block, ty, { data: 0, end: ty.length })
      const next = { key: 'TySh', data: 12, end: newTag.length }
      assert.equal(legacyTypeLayer(newTag, { blocks: [next] }), !converted)
      const desc = readDescriptor(newTag, 64)
      assert.deepEqual(desc.at('preserveMe').bytes, extra)
      for (const [key, bytes] of entries)
        assert.deepEqual(desc.at(key)?.bytes, converted ? undefined : bytes)
    }
  }
})

test('duplicate, missing and inconsistent global type references are protected', () => {
  for (const wrong of [0, -1, 8]) {
    const bytes = shared()
    textLayers(bytes).layers[1].index.setInt32(0, wrong)
    const d = openDocument(bytes)
    assert.equal(d.textDocument, undefined)
    assert.throws(() => edit(d, { op: 'editText', id: find(d, 'Title').id, text: 'no' }), /保护/)
    assert.deepEqual(saveDocument(d), bytes)
  }
})

test('Photoshop private PDF streams accept exactly a NUL-shortened Adler prefix only on request', () => {
  const decode = (data, note, limit = 10000) => {
    const pdf = pdfWriter()
    const stream = pdf.stream('/Filter /FlateDecode', data, false)
    const pages = pdf.object('<</Type /Pages /Count 1 /Kids []>>')
    const root = pdf.object('<< /Type /Catalog /Pages ' + pages + ' /Probe ' + stream + ' >>')
    const parsed = pdfObjects(pdf.finish(root, pdf.object('<<>>')))
    return parsed.stream(parsed.catalog.Probe, limit, false, note)
  }
  let calls = 0
  const warn = () => calls++
  for (const n of [1, 256, 512, 4096]) {
    const input = new Uint8Array(n)
    const compressed = deflateSync(input)
    const pos = compressed.subarray(-4).indexOf(0)
    assert.ok(pos >= 0)
    const short = compressed.subarray(0, compressed.length - 4 + pos)
    const before = calls
    assert.deepEqual(decode(compressed, warn), input)
    assert.equal(calls, before)
    assert.throws(() => decode(short), /ZIP/)
    assert.throws(() => decode(short, warn, n - 1), /上限/)
    assert.throws(() => decode(compressed.subarray(0, -5), warn), /ZIP/)
    assert.throws(() => decode(compressed.subarray(0, -4 + pos + 1), warn), /ZIP/)
    if (pos) {
      const damaged = Uint8Array.from(short)
      damaged[damaged.length - 1] ^= 8
      assert.throws(() => decode(damaged, warn), /ZIP/)
    }
    assert.deepEqual(decode(short, warn), input)
    assert.equal(calls, before + 1)
  }
})

test('native v3 color samplers normalize the entire edited list including old 16-byte entries', () => {
  const old = new Uint8Array(8 + 16)
  const v = view(old)
  v.setUint32(0, 3)
  v.setUint32(4, 1)
  v.setUint32(8, 2)
  v.setFloat32(12, 20.25)
  v.setFloat32(16, 8.125)
  v.setInt16(20, -1)
  v.setInt16(22, 8)
  const src = readSamplers(old)
  const data = writeSamplers([...src.samples, { x: 4, y: 10, colorSpace: -1, depth: 8 }], src)
  assert.equal(data.length, 36)
  assert.deepEqual(readSamplers(data).samples.map((s) => [s.source.type, s.x, s.y]), [
    [14, 8.125, 20.25], [14, 4, 10],
  ])
  assert.throws(() => readSamplers(data.subarray(0, -1)))
})

test('document-level data survives Photoshop dropping private resources and preserves other owners on removal', () => {
  const src = original('analysis.psd')
  const resource = resources(src, scanPSD(src)).find((r) => r.id === 4999).payload
  const read = (b, key = 'measurementLog') => documentData(b, scanPSD(b), key)
  assert.deepEqual(read(src), resource)
  const withoutResource = replaceResources(src, scanPSD(src), new Map([[4999, null]]))
  assert.deepEqual(openDocument(withoutResource).measureLog, openDocument(src).measureLog)
  const old = storeDocumentData(src, 'measurementLog', null)
  assert.equal(read(old), undefined)
  const legacy = openDocument(old)
  assert.deepEqual(saveDocument(legacy), old)
  edit(legacy, { op: 'set', id: find(legacy, 'Probe').id, name: 'Legacy' })
  const mirrored = saveDocument(legacy)
  assert.deepEqual(read(mirrored), resource)
  const extra = Uint8Array.of(1, 8, 0, 3)
  const both = storeDocumentData(mirrored, 'lightSource', extra)
  assert.equal(storeDocumentData(both, 'lightSource', extra), both)
  assert.deepEqual(read(both), resource)
  const desc = (bytes) => readDescriptor(payload(bytes, scanPSD(bytes).globalBlocks.find((t) => t.key === 'extn')))
  const field = descriptorField('other', 'long', be32(4321))
  const body = patchDescriptor(desc(both), new Map([['other', field]]))
  const withForeign = replaceGlobalBlocks(both, new Map([['extn', tagData('extn', body, { global: true })]]))
  const one = storeDocumentData(withForeign, 'measurementLog', null)
  assert.deepEqual(read(one, 'lightSource'), extra)
  assert.equal(read(one), undefined)
  const none = storeDocumentData(one, 'lightSource', null)
  assert.deepEqual(desc(none).at('other').bytes, field)
  assert.ok(!desc(none).at('generatorSettings'))
  const large = storeDocumentData(both, 'lightSource', new Uint8Array(16 * 1024 * 1024 + 1))
  assert.equal(read(large, 'lightSource'), undefined)
  assert.deepEqual(read(large), resource)
})

test('an Adobe zero-area reveal-all pixel mask is retained, editable and removable', () => {
  const d = createDocument(35, 20, '#153148')
  const id = edit(d, { op: 'rect', name: 'Sample', x: 2, y: 5, width: 15, height: 9, color: '#feb500' })
  const l = find(d, 'Sample')
  l.mask = { left: 0, top: 0, right: 0, bottom: 0, defaultColor: 255 }
  const native = openDocument(saveDocument(d))
  const m = userMask(find(native, 'Sample'))
  assert.ok(m && !m.canvas && m.defaultColor === 255)
  const inverted = openDocument(saveDocument(native))
  edit(inverted, { op: 'invertMask', id })
  const dark = verifySaved(inverted, saveDocument(inverted))
  assert.equal(userMask(find(dark, 'Sample')).defaultColor, 0)
  edit(dark, { op: 'maskStroke', id, points: [[6, 3], [6, 16]], size: 4, value: 255 })
  const painted = verifySaved(dark, saveDocument(dark))
  const g = userMask(find(painted, 'Sample')).canvas.getContext('2d')
  assert.equal(g.getImageData(6, 9, 1, 1).data[0], 255)
  assert.equal(g.getImageData(12, 9, 1, 1).data[0], 0)
  edit(native, { op: 'maskOptions', id, density: 0.8, disabled: true })
  const back = verifySaved(native, saveDocument(native))
  const changed = userMask(find(back, 'Sample'))
  assert.equal(changed.disabled, true)
  assert.equal(changed.userMaskDensity, 0.8)
  edit(back, { op: 'removeMask', id })
  const after = verifySaved(back, saveDocument(back))
  assert.equal(userMask(find(after, 'Sample')), undefined)
})

test('map curves use Crv v3, point curves use v4, and malformed versions stay blocked', () => {
  for (const pencil of [true, false]) {
    const value = pencil ? Uint8Array.from({ length: 256 }, (_, i) => 255 - i)
      : Uint8Array.of(0, 2, 0, 0, 0, 0, 0, 255, 0, 255)
    const rows = new Map([[0, value]])
    const bytes = writeCurveRecords({ version: 1, pencil, rows, extra: rows })
    const { extraVersionOffset, active } = readCurveRecords(bytes)
    assert.equal(view(bytes).getUint16(extraVersionOffset), pencil ? 3 : 4)
    assert.deepEqual(active.get(0), value)
    view(bytes).setUint16(extraVersionOffset, 4)
    assert.deepEqual(readCurveRecords(bytes).active.get(0), value)
    view(bytes).setUint16(extraVersionOffset, pencil ? 2 : 3)
    assert.throws(() => readCurveRecords(bytes), /曲线扩展/)
  }
})

test('animation resource lengths, state blend enums and LUT block alignment match Adobe records', () => {
  const bytes = original('frames.psd')
  const animation = frameResources(bytes, scanPSD(bytes)).mani.payload
  const index = Buffer.from(animation).indexOf('AnDs')
  const length = view(animation).getUint32(index + 4)
  assert.equal(length % 4, 0)
  assert.equal(12 + view(animation).getUint32(8), animation.length)
  const marker = Buffer.from(animation).indexOf('FsIDlong')
  assert.ok(marker > 0)
  assert.equal(view(animation).getUint32(marker + 8), 0)
  for (const name of ['comps.psd', 'frames.psd']) {
    const s = Buffer.from(original(name)).toString('latin1')
    assert.ok(s.includes('knockout') && !s.includes('knockout\x00\x00\x00\x00none'))
  }
  const next = openDocument(original('lookup-grid.psd'))
  const id = find(next, 'LookupTarget').id
  edit(next, { op: 'editAdjustment', id, kind: 'color lookup', settings: { tableOrder: 'rgb' } })
  const out = saveDocument(next)
  verifySaved(next, out)
  const block = scanPSD(out).records.flatMap((r) => r.blocks).find((t) => t.key === 'clrL')
  assert.equal(block.length % 4, 0)
})
