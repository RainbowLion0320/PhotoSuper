import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { file, linked, documents, preset } from './migration-batch-fixture.js'
import { migrationSample, deliveryFixture } from './protection-migration.js'
import { localCMYK } from './local-cmyk.js'
import { absentText, recoveryCases, whitePreview } from './preview-recovery.js'
import { previewState } from '../core/preview-source.js'
import { iccFile, profileOf } from '../core/color-profile.js'
import { photoshopRisks } from '../core/adjustment-risk.js'
import { adjustmentSource } from '../core/adjustment-source.js'
import { renderPrecise } from '../core/compositor.js'
import { byteSource } from '../core/large-source.js'
import { verifyMigration, isMigrationArchive, memberSource } from '../core/migration-archive.js'
import { migrateProjects } from '../core/project-migration.js'
import { matchProjectLinks, linkTargets } from '../core/link-package.js'
import { migrationZip, plainSourcePath, pathAllocator } from '../core/migration-zip.js'
import { openDocument, flatten, locate } from '../core/document.js'
import { assetById } from '../core/linked-data.js'
import { scanPSD } from '../core/preserve.js'
import { fontRanges } from '../core/type-search.js'
import { readTiffIndex } from '../core/tiff-ifd.js'
import { resources } from '../core/resources.js'
import { readThumbnail } from '../core/thumbnail.js'
import { Workspace, sha256 } from '../cli/files.js'
import { readFileSync, mkdtempSync, existsSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function run(files, options = {}, hooks = {}) {
  const chunks = []
  const report = await migrateProjects(files, options, { write: (b) => chunks.push(b), ...hooks })
  const bytes = Buffer.concat(chunks)
  assert.equal(bytes.length, report.bytes)
  const entries = unzipSync(bytes)
  const manifest = JSON.parse(new TextDecoder().decode(entries['migration.json']))
  assert.equal(manifest.schema, 'PhotoSuper.migration/1')
  assert.deepEqual(manifest.summary, report.summary)
  assert.deepEqual(manifest.files, report.files)
  for (const row of report.files) {
    if (row.status === 'failed') {
      assert(!row.output)
      continue
    }
    const b = entries[row.output]
    assert.equal(b.length, row.bytes)
    assert.equal(sha256(b), row.sha256)
  }
  return { report, entries, bytes }
}

test('preview repair only writes requested copies, audits their redraw and records every restored type layer', async () => {
  const rows = Array.from(recoveryCases())
  const normal = whitePreview('tint')
  const inputs = rows.map((row) => file(row.bytes, row.file)).concat(file(normal, 'control.psd'))
  const { entries, report } = await run(inputs, { rebuildPreviews: 'flagged', restoreText: true, previews: true })
  assert.equal(report.summary.rebuiltPreviews, rows.length)
  assert.equal(report.summary.restoredText, 4)
  assert.equal(report.summary.thumbnails, inputs.length)
  assert.equal(report.summary.failed, 0)
  for (const [i, row] of report.files.entries()) {
    const opened = openDocument(entries[row.output])
    if (i === rows.length) {
      assert.equal(row.previewRepair, undefined)
      assert.deepEqual(entries[row.output].slice(scanPSD(entries[row.output]).composite),
        normal.slice(scanPSD(normal).composite))
      continue
    }
    const { bytes, state } = rows[i]
    assert.deepEqual(new Uint8Array(await inputs[i].arrayBuffer()), bytes)
    assert.equal(row.previewIssue, state)
    assert.equal(row.previewRepair.state, state)
    assert.equal(row.previewRepair.readback.max, 0)
    assert.ok(row.previewRepair.change.affected)
    assert.equal(row.previewRepair.restoredText, state === 'text' ? 1 : 0)
    assert.equal(previewState(opened), undefined)
    assert.equal(row.status, 'review')
  }
})

test('batch reports clipped lettering and applies position changes only in fit mode', async () => {
  const inputs = [file(absentText(true, 0), 'title.psb'), file(absentText(), 'body.psd')]
  for (const restoreText of [true, 'fit']) {
    const { entries, report } = await run(inputs, { rebuildPreviews: 'flagged', restoreText })
    const [title, body] = report.files
    const fit = restoreText === 'fit'
    assert.deepEqual(title.previewRepair.placement, { clipped: fit ? 0 : 1, moved: fit ? 1 : 0 })
    assert.deepEqual(body.previewRepair.placement, { clipped: 0, moved: 0 })
    assert.equal(openDocument(entries[title.output]).layers[1].text.transform[5] > 0, fit)
    assert.equal(openDocument(entries[body.output]).layers[1].text.transform[5], 80)
    assert.match(title.warnings.join(''), fit ? /适配画布/ : /超出画布/)
  }
})

test('batch recovery keeps suspect previews by default and requires explicit permission for missing type', async () => {
  const type = absentText(true)
  const white = whitePreview('matte')
  const inputs = [file(type, 'title.psb'), file(white, 'white.psd')]
  const unchanged = await run(inputs)
  for (const [i, bytes] of [type, white].entries()) {
    const row = unchanged.report.files[i]
    assert.equal(row.previewIssue, ['text', 'matte'][i])
    assert.deepEqual(unchanged.entries[row.output], bytes)
  }
  const safe = await run(inputs, { rebuildPreviews: 'flagged' })
  assert.equal(safe.report.summary.rebuiltPreviews, 1)
  assert.equal(safe.report.summary.restoredText, 0)
  assert.deepEqual(safe.entries[safe.report.files[0].output], type)
  assert.match(safe.report.files[0].warnings.join(''), /补绘缺失文字/)
  const explicit = await run([file(whitePreview('tint'), 'control.psd')], { rebuildPreviews: 'all' })
  assert.equal(explicit.report.files[0].previewRepair.state, 'requested')
  assert.equal(explicit.report.files[0].previewRepair.readback.max, 0)
  await assert.rejects(run(inputs, { restoreText: true }), /重建预览的范围/)
  await assert.rejects(run(inputs, { rebuildPreviews: true }), /全部重建/)
})

test('resolve explicit asset directories case insensitively without treating any stored path as a file', () => {
  const { doc, assets } = linked()
  const targets = linkTargets(doc)
  const match = (files) => matchProjectLinks(doc, targets, files).map((m) => m.index)
  assert.deepEqual(match(assets), [1, 0])
  assert.deepEqual(match(assets.slice().reverse()), [0, 1])
  assert.deepEqual(match(assets.slice(0, 1)), [-1, 0])
  assert.deepEqual(match(assets.map((f) => ({ name: f.name, size: f.size }))), [-1, -1])
  assert.deepEqual(
    match(assets.map((f) => ({ ...f, name: f.name, size: f.size, relativePath: 'Only/Assets/Art.psd' }))),
    [-1, -1],
  )
  const first = assetById(doc, locate(doc, targets[0].id).l.placedLayer.id).linkedFile
  first.fullPath = 'file:///Old%20team/AreaA/Assets/Art.psd'
  assert.deepEqual(match(assets), [-1, -1])
  delete first.fullPath
  first.relativePath = first.originalPath = 'file:///Old%20team/areaa/assets/art.psd'
  targets[1].locked = true
  assert.deepEqual(match(assets), [-1, -1])
})

test('copying and embedding preserve the untouched composite, masks, shared placement and compressed channel records', async () => {
  const { b, assets, doc } = linked(true)
  const source = file(b, 'Studio/Poster.pdd')
  const unchanged = await run([source])
  assert.deepEqual(unchanged.entries['Projects/Studio/Poster.psb'], b)
  assert.equal(unchanged.report.summary.review, 1)
  assert.equal(unchanged.report.files[0].unchanged, true)
  const { entries, report } = await run([source], { assets })
  assert.equal(report.summary.embedded, 2)
  assert.equal(report.summary.review, 0)
  assert(report.files[0].links.every((a) => a.cache === 'matched' && a.byFolder))
  const result = entries['Projects/Studio/Poster.psb']
  const channels = (bytes) =>
    scanPSD(bytes).records.flatMap((r) => r.channels.map((c) => bytes.slice(c.start, c.end)))
  assert.deepEqual(channels(result), channels(b))
  assert.deepEqual(result.subarray(scanPSD(result).composite), b.subarray(scanPSD(b).composite))
  const back = openDocument(result)
  assert.equal(linkTargets(back).length, 0)
  for (const l of back.layers.filter((l) => l.placedLayer)) {
    assert.deepEqual(l.placedLayer.transform, locate(doc, l.id).l.placedLayer.transform)
    const expected = assets[l.left === 64 ? 1 : 0]
    assert.deepEqual(assetById(back, l.placedLayer.id).data, new Uint8Array(await expected.arrayBuffer()))
  }
  assert.equal(back.layers[1].placedLayer.id, back.layers[2].placedLayer.id)
})

test('same name, size and dimensions but wrong version leaves 1:1 caches and links unchanged', async () => {
  const { b, assets } = linked()
  const reversed = assets.map((f, i) => file(assets[1 - i], f.relativePath))
  const { report, entries } = await run([file(b, 'Old.psd')], { assets: reversed })
  const row = report.files[0]
  assert.equal(row.status, 'review')
  assert.equal(row.embedded, 0)
  assert(row.links.every((l) => l.status === 'different'))
  assert.deepEqual(entries[row.output], b)
  const partial = await run([file(b, 'Partial.psd')], { assets: assets.slice(0, 1) })
  assert.equal(partial.report.summary.embedded, 1)
  assert.equal(linkTargets(openDocument(partial.entries['Projects/Partial.psd'])).length, 1)
})

test('migration includes TIFF/PDF pages, an attached PSB, font preset, thumbnails, and per-page status', async () => {
  const { files, assets } = documents()
  const { report, entries } = await run(files, { assets, previews: true, preset })
  assert.deepEqual(report.summary, {
    inputs: 6,
    copies: 7,
    review: 0,
    failed: 1,
    embedded: 14,
    typeLayers: 7,
    thumbnails: 7,
  })
  assert.deepEqual(
    report.files.filter((r) => r.page).map((r) => r.page),
    [1, 2, 1, 2],
  )
  assert.equal(report.files.filter((r) => r.attachment && r.format === 'PSB').length, 1)
  assert.match(report.files.at(-1).error, /文件头过短/)
  for (const { output } of report.files.filter((r) => r.output)) {
    const b = entries[output],
      doc = openDocument(b)
    assert(readThumbnail(resources(b, scanPSD(b)).find((r) => r.id === 1036).payload))
    assert.deepEqual(
      fontRanges(flatten(doc.layers).find((l) => l.text).text).map((r) => r.font),
      ['Arial-BoldMT'],
    )
  }
  await assert.rejects(migrateProjects(files, { preset: { ...preset, ids: [1] } }), /方案/)
})

test('migration names hidden risks without altering unprotected inputs and skips blocked pages on request', async () => {
  const files = deliveryFixture()
  const original = await run(files)
  assert.deepEqual([original.report.summary.atRisk, original.report.summary.protectedAdjustments], [8, 0])
  assert.equal(original.report.summary.review, 6)
  const row = original.report.files[0]
  assert.equal(row.unchanged, true)
  assert.equal(row.photoshop[1].visible, false)
  assert.match(row.warnings[0], /Inverse <A>/)
  const { report, entries, bytes } = await run(files, { protectAdjustments: true, previews: true, preset })
  assert.deepEqual(report.summary, {
    inputs: 7,
    copies: 6,
    failed: 1,
    atRisk: 8,
    protectedAdjustments: 6,
    typeLayers: 6,
    thumbnails: 6,
    embedded: 0,
    review: 0,
  })
  assert.match(report.files[4].error, /图层切片/)
  assert.equal(report.files[3].protection, undefined)
  assert.equal((await verifyMigration(byteSource(bytes))).accepted.length, 6)
  for (const [i, r] of report.files.entries()) {
    if (!r.output) continue
    const doc = openDocument(entries[r.output])
    assert.equal(photoshopRisks(doc).length, 0)
    assert.equal(doc.psb, r.format === 'PSB')
    assert.equal(fontRanges(doc.layers.at(-1).text)[0].font, 'Arial-BoldMT')
    if (!r.protection) continue
    assert.equal(r.protection.display.max, 0)
    assert.equal(r.protection.remainingLayers, 1)
    const smart = assetById(doc, doc.layers[0].placedLayer.id)
    assert.deepEqual(photoshopRisks(openDocument(adjustmentSource(smart.data))), r.photoshop)
    const reference = await run([files[i]], { preset })
    assert.deepEqual(
      renderPrecise(doc, true).process,
      renderPrecise(openDocument(reference.entries[reference.report.files[0].output]), true).process,
    )
  }
  const fresh = await run(files, { protectAdjustments: true })
  assert.deepEqual(
    Buffer.from(fresh.entries[fresh.report.files[3].output]),
    Buffer.from(await files[3].arrayBuffer()),
  )
  await assert.rejects(run(files, { protectAdjustments: 1 }), /保护/)
  await assert.rejects(run(files, { workingProfile: profileOf('srgb') }), /CMYK/)
})

test(
  'migration applies a press to untagged PSD, TIFF and PDF but never embeds it',
  {
    skip: !existsSync(localCMYK),
  },
  async () => {
    const profileData = readFileSync(localCMYK)
    const workingProfile = iccFile(profileData)
    const files = deliveryFixture()
      .slice(-5)
      .filter((f) => !/Slices/.test(f.name))
    files.push(file(migrationSample('CMYK', 8, { profileData }), 'Design/Tagged.psd'))
    const options = { workingProfile, preset, protectAdjustments: true, previews: true }
    const { report, entries } = await run(files, options)
    assert.equal(report.summary.copies, 5)
    assert.equal(report.summary.review, 0)
    assert.equal(report.summary.protectedAdjustments, 4)
    for (const r of report.files) {
      const tagged = r.source.endsWith('Tagged.psd')
      assert.equal(r.workingProfile, !tagged && r.mode === 'CMYK' ? workingProfile.name : undefined)
      if (!r.protection) continue
      const doc = openDocument(entries[r.output])
      const data = assetById(doc, doc.layers[0].placedLayer.id).data
      for (const item of [doc, openDocument(data), openDocument(adjustmentSource(data))]) {
        assert.equal(item.profile?.name, tagged ? workingProfile.name : undefined)
        assert.equal(item.workingProfile, undefined)
      }
      assert.equal(r.protection.display.max, 0)
      assert.equal(r.protection.display.alphaMax, 0)
    }
  },
)

test('a corrupt layer tag on a later TIFF page cannot silently become a single layer or discard other pages', async () => {
  const { files, assets } = documents()
  const bytes = new Uint8Array(await files.find((f) => f.name.endsWith('.tif')).arrayBuffer())
  const tag = readTiffIndex(bytes).pages[1].tags.get(37724)
  tag.data.fill(255, 40, 44)
  assert.throws(() => openDocument(bytes, { page: 2 }), /图层数据块标识/)
  const { report } = await run([file(bytes, 'Pages.tif'), files[0]], { assets })
  assert.deepEqual(
    report.files.map((f) => [f.page, f.status]),
    [
      [1, 'ok'],
      [2, 'failed'],
      [undefined, 'ok'],
    ],
  )
  assert.match(report.files[1].error, /图层数据块标识/)
})

test('archive paths reject traversal, reserved device names, file/directory collisions and overlong UTF-8 labels', async () => {
  const allocate = pathAllocator()
  assert.equal(allocate('A/Name.psdt', false), 'Projects/A/Name.psd')
  assert.equal(allocate('A/name.pdd', false), 'Projects/A/name-2.psd')
  assert.equal(allocate('a/Name.psd', false), 'Projects/a-2/Name.psd')
  assert.equal(allocate('A/name.psd/NUL.psb', true), 'Projects/A/name.psd-2/_NUL.psb')
  const long = allocate('短'.repeat(240) + '.psd', false)
  assert(Buffer.byteLength(long) < 255)
  assert(!long.includes('\ufffd'))
  for (const rel of ['C:\\old\\Test.psd', '/usr/Test.psd', 'x/../Test.psd', '//server/share/Test.psd'])
    assert.equal(plainSourcePath({ name: 'Test.psd', relativePath: rel }), 'Test.psd')
  const zip = migrationZip(() => {})
  await assert.rejects(
    zip.add('../Other.psd', 1, () => {}),
    /文件名/,
  )
  await assert.rejects(
    zip.add('A', 3, (push) => push(Uint8Array.of(0, 1))),
    /不完整/,
  )
})

test('changed input, cancellation, I/O failure and size mismatch never commit a partial ZIP or overwrite', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'photosuper-move-'))
  const workspace = new Workspace(folder)
  const target = join(folder, 'result.zip')
  t.after(() => {
    if (existsSync(target)) unlinkSync(target)
    rmdirSync(folder)
  })
  const { b } = linked()
  const f = file(b, 'A.psd')
  const save = (fn) => workspace.writeChunks('result.zip', ['.zip'], fn)
  await assert.rejects(
    save(async (write) => {
      write(b)
      return { bytes: 1 }
    }),
    /Incomplete/,
  )
  assert(!existsSync(target))
  await assert.rejects(
    save((write) =>
      migrateProjects(
        [
          {
            name: 'A.psd',
            withSource: async (task) => {
              await task({ size: b.length, read: (offset, n) => b.slice(offset, offset + n) })
              throw Error('stale')
            },
          },
        ],
        {},
        { write },
      ),
    ),
    /stale/,
  )
  assert(!existsSync(target))
  await assert.rejects(
    save((write) =>
      migrateProjects(
        [f],
        {},
        {
          write: (chunk) => {
            write(chunk)
            throw Error('disk full')
          },
        },
      ),
    ),
    /disk full/,
  )
  assert(!existsSync(target))
  const stop = new AbortController()
  await assert.rejects(
    save((write) =>
      migrateProjects(
        [f],
        {},
        {
          signal: stop.signal,
          write: (chunk) => {
            write(chunk)
            stop.abort()
          },
        },
      ),
    ),
    { name: 'AbortError' },
  )
  assert(!existsSync(target))
  const receipt = await save((write) => migrateProjects([f], {}, { write }))
  await assert.rejects(
    save(() => {}),
    { code: 'OUTPUT_EXISTS' },
  )
  assert.equal(sha256(readFileSync(target)), receipt.sha256)
})

test('a missing target or a confirmed glyph hole leaves the exact text record and shared content in place', async () => {
  const { b } = linked()
  const src = file(b, 'Check.psd')
  for (const status of ['missing', 'exact']) {
    const { report, entries } = await run(
      [src],
      { preset },
      {
        checkFonts: (usage) => {
          const group = usage.get('Arial-BoldMT')
          const [id, chars] = [...group][0]
          assert.deepEqual([...chars].sort(), ['A', 'a', 'h', 'l', 'p'])
          return new Map([
            [
              'Arial-BoldMT',
              status === 'missing'
                ? { status }
                : { status, checked: 5, missing: 1, byLayer: new Map([[id, 1]]) },
            ],
          ])
        },
      },
    )
    const row = report.files[0]
    assert.equal(row.fontChecks[0].skipped.length, 1)
    assert.equal(row.typeLayers, 0)
    assert.deepEqual(entries[row.output], b)
  }
})

test('open verified migration members by range, isolate damaged content and restrict reads to one document', async () => {
  const { files, assets } = documents()
  const { bytes } = await run(files, { assets, preset, previews: true })
  assert.equal(await isMigrationArchive(byteSource(bytes)), true)
  assert.equal(await isMigrationArchive(byteSource(new Uint8Array(120))), false)
  const source = byteSource(bytes)
  const clean = await verifyMigration(source)
  assert.equal(clean.accepted.length, 7)
  assert.equal(clean.failed, 1)
  const entry = clean.accepted[3]
  const file = memberSource(source, entry)
  for (const [off, n] of [
    [-1, 1],
    [0, file.size + 1],
    [file.size, 1],
    [2 ** 53, 0],
    [4, -1],
  ])
    assert.throws(() => file.read(off, n), /区段/)
  const doc = openDocument(file.read(0, file.size))
  assert.equal(doc.layers.length, 5)
  assert.equal(doc.layers.filter((l) => l.mask).length, 1)
  const altered = bytes.slice()
  altered[entry.offset + 189] ^= 0x0f
  const broken = await verifyMigration(byteSource(altered))
  assert.deepEqual(broken.rejected, [entry.relativePath])
  assert.deepEqual(
    broken.accepted,
    clean.accepted.filter((r) => r !== entry),
  )
})

test('a migration reader accepts only verified canonical stored members and a checked inventory', async () => {
  const { files } = documents()
  const { bytes } = await run(files)
  const item = (await verifyMigration(byteSource(bytes))).accepted[0]
  const directory = bytes.readUInt32LE(bytes.length - 6)
  const metadata = bytes.indexOf(Buffer.from('PhotoSuper.migration/1'))
  assert(metadata > 0)
  for (const offset of [
    8,
    30,
    item.offset + item.size + 4,
    metadata,
    directory + 24,
    directory + 42,
    directory + 46,
    bytes.length - 3,
  ]) {
    const changed = Buffer.from(bytes)
    changed[offset] ^= 8
    await assert.rejects(verifyMigration(byteSource(changed)))
  }
  const stop = new AbortController()
  await assert.rejects(
    verifyMigration(byteSource(bytes), { signal: stop.signal, progress: () => stop.abort() }),
    { name: 'AbortError' },
  )
  await assert.rejects(verifyMigration(byteSource(bytes.subarray(0, bytes.length - 1))), /记录|目录/)
})

test('native and WebAssembly digest paths validate both CRC and SHA-256, including non-aligned chunks', async () => {
  const { archiveHash } = await import('../app/archive-hash.js')
  const { crc32 } = await import('node:zlib')
  const digest = await archiveHash()
  assert(digest)
  const { b } = linked(true)
  const { bytes } = await run([file(b, 'Studio/B.psb')], {}, { digest })
  const source = byteSource(bytes)
  const expected = await verifyMigration(source, { digest })
  assert.equal(expected.accepted.length, 1)
  const progress = []
  let corrupt = false
  source.archiveDigest = async (offset, size, signal, step) => {
    const a = source.read(offset, size)
    step(size)
    return { crc32: crc32(a), sha256: corrupt ? '0'.repeat(64) : sha256(a) }
  }
  assert.deepEqual(await verifyMigration(source, { progress: (v) => progress.push(v.done) }), expected)
  assert.deepEqual(progress, [b.length])
  corrupt = true
  assert.deepEqual((await verifyMigration(source)).rejected, ['Studio/B.psb'])
  const hash = digest()
  for (let i = 0; i < b.length; i += 211) hash.update(b.subarray(i, i + 211))
  assert.equal(hash.checksum(), crc32(b))
  assert.equal(Buffer.from(hash.digest()).toString('hex'), sha256(b))
})
