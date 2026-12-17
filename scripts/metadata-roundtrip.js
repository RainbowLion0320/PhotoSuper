// Validate a real edit without moving compressed layer data or changing a
// camera byte. Supply directories of PSD/PSB files and an empty scratch dir
// via PHOTOSUPER_VERIFY_DIR for scripts/verify-metadata.py.
import { openDocument, saveDocument, applyOperation as edit, snapshot } from '../core/document.js'
import { fileInfo, metadataRecords } from '../core/file-info.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { runCorpus } from './corpus.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import assert from 'node:assert/strict'

const folder = process.env.PHOTOSUPER_VERIFY_DIR
const same = (x, y) => x === y || (x && y && Buffer.compare(x, y) === 0)
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const source = readFileSync(file),
      d = openDocument(source)
    const before = scanPSD(source)
    row.name = createHash('sha256').update(row.file).digest('hex') + (d.psb ? '.psb' : '.psd')
    const base = metadataRecords(d)
    row.exif = base.has(1058) || base.has(1059)
    row.iptc = base.has(1028)
    row.xmp = base.has(1060)
    const op = {
      op: 'metadata',
      fields: { title: '档案 · 蓝', keywords: ['Blue', '影像'], rating: 4, credit: 'PhotoSuper' },
      localized: { title: { en: 'Blue Archive' } },
    }
    edit(d, op)
    const bytes = saveDocument(d),
      saved = verifySaved(d, bytes),
      after = scanPSD(bytes),
      info = fileInfo(saved)
    assert.equal(info.fields.title, op.fields.title)
    assert.equal(info.localized.title.en, 'Blue Archive')
    assert.equal(info.digest, 'match')
    assert(same(source.subarray(before.layerMask), bytes.subarray(after.layerMask)))
    assert(same(source.subarray(0, before.resources), bytes.subarray(0, after.resources)))
    const out = metadataRecords(saved)
    for (const [id, v] of base) if (![1028, 1060, 1061].includes(id)) assert(same(v, out.get(id)))
    row.layers = after.records.length
    row.channels = after.records.reduce((n, r) => n + r.channels.length, 0)
    const geo = snapshot(saved)
    edit(geo, { op: 'metadata', gps: { latitude: 12.345678, longitude: -7.654321, altitude: 12.5 } })
    assert(Math.abs(fileInfo(geo, { gps: true }).gps.latitude - 12.345678) < 1e-7)
    edit(geo, { op: 'metadata', remove: ['location', 'contact', 'history', 'thumbnails'] })
    const clean = fileInfo(geo)
    assert(!clean.hasGps && !clean.history && !clean.thumbnail)
    assert.equal(clean.fields.title, op.fields.title)
    row.removed = true
    if (folder) writeFileSync(join(folder, row.name), bytes)
    row.ok = true
  } catch (e) {
    row.error = e.message
  }
  return row
})
