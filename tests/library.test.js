import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { staleFixture } from './library-fixture.js'
import { applyOperation, openDocument, saveDocument, createDocument } from '../core/document.js'
import { resources } from '../core/resources.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { largeIndex } from '../core/large-index.js'
import { byteSource } from '../core/large-source.js'
import { readWindow } from '../core/large-window.js'
import { returnWindow } from '../core/large-edit.js'
import { previewCopy } from '../core/large-output.js'
import { readThumbnail, thumbnailPixels } from '../core/thumbnail.js'
import { checkProject, indexProject, previewProject, libraryReport, inspectProject, projectFile } from '../core/project-library.js'

const thumb = (bytes, id = 1036) => resources(bytes, scanPSD(bytes)).find((r) => r.id === id)?.payload
const edit = (d) => applyOperation(d, { op: 'rect', x: 0, y: 0, width: d.width, height: d.height, color: '#e4b427' })
const card = (path) => new File([readFileSync('validation/photoshop/cases/' + path)], path)

test('preview-only repair retains every layer and composite byte. Large writes refresh existing previews only', async () => {
  for (const ids of [[], [1033, 1036]]) {
    const src = staleFixture({ depth: 16, psb: true }, ids)
    const s = await largeIndex(byteSource(src))
    const copy = await previewCopy(s)
    const bytes = await copy.output.read(0, copy.output.size)
    assert.equal(copy.thumbnail, ids.length ? 'refreshed' : 'added')
    assert.deepEqual(bytes.subarray(copy.index.layerMask), src.subarray(s.layerMask))
    const first = readThumbnail(thumb(bytes))
    assert.equal(first.width, 160)
    assert.ok(first.data[0] > 210 && first.data[1] < 110)
    for (const layer of [1, undefined]) {
      const win = await readWindow(s, { layer, region: { x: 0, y: 0, width: 76, height: 55 } })
      const d = openDocument(win.bytes)
      edit(d)
      const result = await returnWindow(s, win, d)
      const encoded = await result.output.read(0, result.output.size)
      if (!ids.length) assert.equal(thumb(encoded), undefined)
      for (const id of ids) {
        assert.equal(result.thumbnail, 'refreshed')
        const updated = readThumbnail(thumb(encoded, id), id)
        assert.equal(updated.width, 160)
        assert.ok(updated.data[1] > 150 && updated.data[2] < 60)
        assert.ok(updated.data.at(-4) > 210 && updated.data.at(-3) < 100)
      }
    }
  }
})

test('JPEG thumbnails refresh for visible changes, including older BGR files and high depth', () => {
  for (const settings of [{}, { depth: 16, psb: true }, { depth: 32 }, { mode: 'CMYK', depth: 16 }, { mode: 'Lab' }]) {
    const original = staleFixture(settings, [1033, 1036])
    const doc = openDocument(original)
    assert.deepEqual(saveDocument(doc), original)
    edit(doc)
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    for (const id of [1033, 1036]) {
      const initial = readThumbnail(thumb(original, id), id)
      assert.ok(initial.data[0] < 20 && initial.data[2] > 180)
      const after = readThumbnail(thumb(bytes, id), id)
      assert.equal(after.width, 160)
      assert.equal(after.height, 98)
      const [r, g, b] = after.data
      assert.ok(r > 180 && g > 120 && b < 95, JSON.stringify({ settings, id, r, g, b }))
    }
  }
})
test('thumbnail privacy, invisible RGB and metadata-only operations', () => {
  const original = staleFixture({}, [1033, 1036])
  const doc = openDocument(original)
  applyOperation(doc, { op: 'metadata', fields: { title: 'PhotoSuper' } })
  assert.deepEqual(thumb(saveDocument(doc)), thumb(original))
  applyOperation(doc, { op: 'metadata', remove: ['thumbnails'] })
  edit(doc)
  const bytes = saveDocument(doc)
  verifySaved(doc, bytes)
  assert.equal(thumb(bytes), undefined)
  assert.equal(thumb(bytes, 1033), undefined)
  const fresh = createDocument(13, 16)
  edit(fresh)
  assert.equal(thumb(saveDocument(fresh)), undefined)
  const pixels = thumbnailPixels(fresh, { width: 2, height: 1, data: Uint8Array.of(13, 0, 145, 0, 0, 0, 0, 255) })
  assert.deepEqual([...pixels.data], [255,255,255,255,0,0,0,255])
  const bad = thumb(original).slice()
  new DataView(bad.buffer).setUint32(8, 0xffffff)
  assert.throws(() => readThumbnail(bad), /大小/)
})
test('project browser reads JPEG and sampled composite independently and does not scan unrelated files', async () => {
  assert.ok(!projectFile({ name: '._Mac.psb' }) && projectFile({ name: 'MAC.PSB' }) && !projectFile({ name: 'admin.txt' }))
  const file = new File([staleFixture()], 'Thumb.psd')
  const info = await indexProject(file)
  assert.equal(info.layerCount, 2)
  const embedded = await previewProject(file, info)
  const actual = await previewProject(file, info, null, true)
  assert.equal(embedded.embedded, true)
  assert.equal(actual.embedded, false)
  assert.ok(embedded.data[2] > 180 && actual.data[2] < 140)
  const bad = new File([Uint8Array.of(1,2,3)], 'bad.psd')
  await assert.rejects(indexProject(bad))
  const cancel = new AbortController()
  cancel.abort()
  await assert.rejects(indexProject(file, cancel.signal), { name: 'AbortError' })
  await assert.rejects(previewProject(file, info, cancel.signal), { name: 'AbortError' })
})
test('mixed library preserves format, excludes binary posters and absolute folders from export', async () => {
  const rows = []
  for (const name of ['profile.psb','type.psd','tiff-smart.tif','pdf-text.pdf']) {
    const file = card(name)
    Object.defineProperty(file, 'webkitRelativePath', { value: 'C:/private/' + name })
    const info = await indexProject(file)
    assert.equal(info.format, name.endsWith('.tif') ? 'TIFF' : name.split('.').pop().toUpperCase())
    const preview = await previewProject(file, info)
    assert.ok(preview.width && preview.height)
    const audit = inspectProject(new Uint8Array(await file.arrayBuffer()))
    rows.push({ file, info, audit })
  }
  const report = libraryReport(rows)
  assert.equal(report.files.length, 4)
  assert.ok(report.fonts.length && report.fonts.some((f) => f.layers >= 2))
  assert.ok(!JSON.stringify(report).includes('private'))
  for (const f of report.files) assert.ok(!('poster' in f || 'preview' in f))
  assert.equal(checkProject({ error: 'unset' }), 'error')
  assert.equal(checkProject({ info: { heavy: true } }), 'large')
  assert.equal(checkProject({}), 'pending')
})
