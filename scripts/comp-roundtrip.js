// Record one new native comp on each layered document. Check metadata-only
// edits against raw bytes and exercise every pre-existing comp separately.
import { readFileSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { openDocument, applyOperation, flatten, saveDocument, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { metadataEntries } from '../core/layer-metadata.js'
import { runCorpus } from './corpus.js'

const out = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const result = { file: relative(process.cwd(), file), checks: [] }
  try {
    const bytes = readFileSync(file)
    const d = openDocument(bytes)
    if (d.fixedChannels) {
      result.fixed = true
      return result
    }
    const scan = scanPSD(bytes)
    const existing = d.layerComps?.list || []
    result.existing = existing.length
    const prefix = createHash('sha256').update(file).digest('hex').slice(0, 24)
    const keep = (doc, key) => {
      const b = saveDocument(doc)
      const after = verifySaved(doc, b)
      const filename = prefix + '-' + key + (doc.psb ? '.psb' : '.psd')
      const info = after.layerComps
      const layers = flatten(after.layers).map((l) => [
        l.source,
        l.id,
        Number(!l.hidden),
        Math.round(l.opacity * 255),
      ])
      if (out) writeFileSync(join(out, filename), b, { flag: 'wx' })
      result.checks.push({ filename, active: info?.lastApplied, ids: info?.list.map((c) => c.id), layers })
      return b
    }
    for (const [index] of existing.entries()) {
      const trial = snapshot(d)
      applyOperation(trial, { op: 'comp', action: 'apply', index })
      keep(trial, 'state' + index)
    }
    applyOperation(d, {
      op: 'comp',
      action: 'add',
      name: 'Proof • 全部',
      comment: 'Native test',
      smart: true,
    })
    const b = keep(d, 'record'),
      after = scanPSD(b)
    if (scan.records.length) {
      ok(bytes.subarray(scan.composite).equals(b.subarray(after.composite)), 'composite changed')
      strictEqual(scan.records.length, after.records.length)
      for (const [i, r] of scan.records.entries()) {
        const next = after.records[i]
        ok(
          bytes.subarray(r.dataStart, r.dataEnd).equals(b.subarray(next.dataStart, next.dataEnd)),
          'channels changed',
        )
        const meta = (src, rec) =>
          metadataEntries(
            src,
            rec.blocks.find((block) => block.key === 'shmd'),
          ).filter((e) => e.key !== 'cmls')
        const a = meta(bytes, r),
          preserved = meta(b, next)
        strictEqual(a.length, preserved.length)
        for (let i = 0; i < a.length; i++) ok(a[i].raw.equals(preserved[i].raw), 'metadata ' + a[i].key)
        for (const tag of r.blocks) {
          if (tag.key === 'shmd' || (!r.id && tag.key === 'lyid')) continue
          ok(
            next.blocks.some(
              (c) =>
                c.key === tag.key && bytes.subarray(tag.start, tag.end).equals(b.subarray(c.start, c.end)),
            ),
            'tag ' + tag.key,
          )
        }
      }
    }
    result.ok = true
  } catch (e) {
    result.error = e.message.slice(0, 350)
  }
  return result
}
runCorpus(measure)
