import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { openDocument, saveDocument } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { pdfBook, pdfCanLayer, attachedSource } from '../core/pdf-write.js'
import { pdfObjects } from '../core/pdf-objects.js'
import { runCorpus } from './corpus.js'
import { modeSource } from '../core/mode-edit.js'
const folder = process.env.PHOTOSUPER_VERIFY_DIR
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const raw = readFileSync(file),
      d = openDocument(new Uint8Array(raw.buffer, raw.byteOffset, raw.length)),
      layers = pdfCanLayer(d)
    const name = createHash('sha256').update(row.file).digest('hex')
    Object.assign(row, {
      name: name + '.pdf',
      layers,
      mode: d.mode,
      depth: d.depth,
      width: d.width,
      height: d.height,
      psb: !!d.psb,
    })
    const b = layers ? modeSource(d, saveDocument) : saveDocument(d)
    row.rebuilt = !Buffer.from(b).equals(raw)
    const out = pdfBook([{ doc: d }], { layers, attach: !layers })
    const pdf = pdfObjects(out.bytes)
    const q = layers ? openDocument(out.bytes) : openDocument(attachedSource(pdf, 1))
    const check = saveDocument(q)
    const s = scanPSD(b),
      t = scanPSD(check)
    if (!layers) assert(Buffer.from(check).equals(b))
    assert.equal(s.records.length, t.records.length)
    let planes = 0
    for (let i = 0; i < s.records.length; i++) {
      const a = s.records[i],
        c = t.records[i]
      assert(Buffer.from(b.subarray(a.start, a.end)).equals(check.subarray(c.start, c.end)), 'Layer changed')
      assert(
        Buffer.from(b.subarray(a.dataStart, a.dataEnd)).equals(check.subarray(c.dataStart, c.dataEnd)),
        'Channel changed',
      )
      planes += a.channels.length
    }
    assert.equal(s.channels, t.channels)
    if (layers)
      for (let i = 0; i < t.channels; i++)
        assert.deepEqual(originalPlane(check, t, i), originalPlane(b, s, i))
    if (folder) {
      writeFileSync(join(folder, row.name), out.bytes)
      writeFileSync(join(folder, name + (q.psb ? '.psb' : '.psd')), check)
    }
    row.records = s.records.length
    row.planes = planes
    row.channels = t.channels
    row.ok = true
  } catch (e) {
    row.error = e.message.slice(0, 200)
  }
  return row
})
