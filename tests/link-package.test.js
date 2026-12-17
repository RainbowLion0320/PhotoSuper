import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync } from 'fflate'
import '../cli/engine.js'
import { applyOperation as edit, createDocument, saveDocument, openDocument, locate, renderDocument, flatten } from '../core/document.js'
import { assetById } from '../core/linked-data.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { linkArchive, linkOperations, linkTargets, matchLinks } from '../core/link-package.js'
import { projectStamp } from '../core/packed-project.js'

function model(name = 'Banner.psb', modified = Date.UTC(2024, 0, 31, 13, 8, 57, 487)) {
  const src = createDocument(16, 12, '#7bdfcc', { psb: true })
  const mat = { canvas: renderDocument(src), data: saveDocument(src), filename: name }
  const doc = createDocument(96, 64, '#101d29', { depth: 16 })
  const id = edit(doc, { op: 'placeSmart', ...mat, linked: true, linkPath: '../old/' + name, modified, x: 20, y: 9 })
  const duplicate = edit(doc, { op: 'duplicate', id })
  edit(doc, { op: 'move', id: duplicate, x: 47, y: 20 })
  const file = new File([mat.data], name, { lastModified: modified })
  const source = saveDocument(doc)
  return { source, doc: openDocument(source), id, duplicate, file, mat, modified }
}

test('a link never binds automatically by ambiguous name, revision mismatch or a locked placement', () => {
  const targets = [
    { id: 1, name: 'Banner.psb', size: 123 }, { id: 2, name: 'Poster.psb', size: 457 },
    { id: 3, name: 'Logo.psb', size: 789, locked: true }, { id: 4, name: 'é.psd', size: 50 },
  ]
  const files = [{ name: 'BANNER.PSB', size: 123 }, { name: 'Poster.psb', size: 455 },
    { name: 'Logo.psb', size: 789 }, { name: 'e\u0301.psd', size: 50 }]
  const matches = (t, f, pkg) => matchLinks(t, f, pkg).map((r) => r.reason)
  assert.deepEqual(matches(targets, files), ['matched', 'size', 'locked', 'matched'])
  assert.equal(matches(targets, files, true)[2], 'matched')
  assert.equal(matches(targets, [...files, files[0]])[0], 'ambiguous')
  assert.equal(matches([...targets, { ...targets[0], id: 5 }], files)[0], 'ambiguous')
  assert.equal(matches(targets, [])[0], 'missing')
  const alias = { id: 6, name: 'Banner.psb' }
  assert.deepEqual(matches([targets[0], alias], files), ['ambiguous', 'ambiguous'])
  const collisions = Array.from({ length: 16000 }, (_, i) => ({ ...alias, id: i, size: 45 }))
  assert.ok(matches(collisions, collisions).every((reason) => reason === 'ambiguous'))
  assert.deepEqual(matches([targets[0], { ...alias, size: 456 }], [...files, { ...files[0], size: 456 }]),
    ['matched', 'matched'])
})

test('links keep the actual month, date and millisecond; ZIP stamps match the archive clock', async () => {
  for (const month of [0, 1, 2, 11]) {
    const value = Date.UTC(2024, month, month === 1 ? 29 : 31, 4, 5, 13, 777)
    const { doc, id, file } = model('Banner.psb', value)
    const ref = locate(doc, id).l.placedLayer.id
    assert.equal(new Date(assetById(doc, ref).time).getTime(), value)
    const plan = await linkOperations(doc, [{ id, file }], 'package')
    const packed = linkArchive(doc, plan)
    const linked = openDocument(unzipSync(packed.bytes)[packed.project])
    assert.equal(new Date(assetById(linked, ref).time).getTime(), value - 1777)
    assert.equal(assetById(linked, ref).linkedFile.relativePath, file.name)
  }
})

test('a relocated locked package keeps raw layer channels and imports as a self-contained editable PSD or PSB', async () => {
  const { doc, id, duplicate, file, mat } = model()
  const layer = locate(doc, duplicate).l
  layer.locked = true
  const bindings = [{ id, file }]
  await assert.rejects(linkOperations(doc, bindings, 'link'), /锁定/)
  const plan = await linkOperations(doc, bindings, 'package', null, { name: 'Banner.psb' })
  assert.equal(plan.entries[0].relocate, true)
  const archive = linkArchive(doc, plan)
  const files = unzipSync(archive.bytes)
  assert.equal(files['Banner.psb'].length, mat.data.length)
  assert.deepEqual(files['Banner.psb'], mat.data)
  const original = doc.original, packed = files[archive.project]
  const channels = (bytes) => scanPSD(bytes).records.flatMap((r) => r.channels.map((c) => bytes.slice(c.start,c.end)))
  assert.deepEqual(channels(packed), channels(original))
  const imported = openDocument(archive.bytes)
  assert.equal(linkTargets(imported).length, 0)
  assert.equal(imported.packageImport.contents.length, 1)
  const back = verifySaved(imported, saveDocument(imported, { psb: true }))
  assert.equal(back.psb, true)
  const refs = flatten(back.layers).filter((l) => l.placedLayer)
  assert.equal(refs.length, 2)
  assert.ok(refs.every((l) => !l.placedLayer.external))
  for (const l of refs) assert.deepEqual(l.placedLayer.transform, locate(doc, l.id).l.placedLayer.transform, 'original transform retained')
  assert.equal(refs[0].placedLayer.id, refs[1].placedLayer.id)
  assert.deepEqual(back.assets[0].data, mat.data)
  assert.equal(saveDocument(doc), original)
})

test('missing or altered package members fail closed; a project name collision receives a portable distinct name', async () => {
  const { doc, id, duplicate, file } = model()
  await assert.rejects(linkOperations(doc, [], 'package'), /选择素材/)
  await assert.rejects(linkOperations(doc, [{ id, file }, { id: duplicate, file }], 'package'), /同一原件/)
  const plan = await linkOperations(doc, [{ id, file }], 'package', null, { name: 'Banner.psd', psb: true })
  const result = linkArchive(doc, plan, true)
  const files = unzipSync(result.bytes)
  assert.deepEqual(Object.keys(files), ['Banner.psb', 'Banner-2.psb'])
  const read = openDocument(result.bytes)
  assert.equal(read.psb, true)
  const main = [files[result.project], projectStamp()]
  assert.throws(() => openDocument(zipSync({ 'Banner.psb': main })), /大小不符/)
  assert.throws(() => openDocument(zipSync({ 'Banner.psb': main, 'Banner-2.psb': new Uint8Array(20) })), /大小不符/)
  assert.throws(() => openDocument(zipSync({ 'Banner.psb': main, '../Banner-2.psb': files['Banner-2.psb'] })), /非法|同一目录/)
  const bad = result.bytes.slice()
  bad[bad.length >> 1] ^= 1
  assert.throws(() => openDocument(bad), /校验失败/)
  assert.equal(linkTargets(doc).length, 1)
})
