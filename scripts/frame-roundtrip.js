import { readFileSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { openDocument, applyOperation, flatten, saveDocument, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { frameItems, sequence } from '../core/frames.js'
import { scanPSD } from '../core/preserve.js'
import { metadataEntries } from '../core/layer-metadata.js'
import { resources } from '../core/resources.js'
import { runCorpus } from './corpus.js'
const out = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const result = { file: relative(process.cwd(), file), checks: [] }
  try {
    const src = readFileSync(file)
    let d = openDocument(src)
    if (d.fixedChannels) {
      result.fixed = true
      return result
    }
    if (d.videoMode) {
      result.video = true
      return result
    }
    const scan = scanPSD(src),
      existing = d.frameMode ? frameItems(d) : []
    result.existing = existing.length
    const prefix = createHash('sha256').update(file).digest('hex').slice(0, 22)
    function store(doc, key) {
      const bytes = saveDocument(doc),
        after = verifySaved(doc, bytes)
      const filename = prefix + '-' + key + (doc.psb ? '.psb' : '.psd')
      const seq = sequence(after)
      const layers = flatten(after.layers).map((l) => [
        l.source,
        l.id,
        Number(!l.hidden),
        Math.round(l.opacity * 255),
        l.left,
        l.top,
      ])
      if (out) writeFileSync(join(out, filename), bytes, { flag: 'wx' })
      result.checks.push({
        filename,
        active: seq.activeFrame,
        repeats: seq.repeats,
        ids: seq.frames,
        delays: frameItems(after).map((f) => Math.round(f.delay * 100)),
        layers,
      })
      return bytes
    }
    for (const { index } of existing) {
      const test = snapshot(d)
      applyOperation(test, { op: 'frame', action: 'apply', index })
      store(test, 'active' + index)
    }
    const frame = (o) => applyOperation(d, { op: 'frame', ...o })
    if (!existing.length) frame({ action: 'create', delay: 0.15 })
    frame({ action: 'duplicate' })
    frame({ action: 'loop', repeats: 3 })
    frame({ action: 'timing', delay: 0.27, dispose: 'dispose' })
    frame({ action: 'reverse' })
    const b = store(d, 'record'),
      after = scanPSD(b)
    if (scan.records.length) {
      ok(src.subarray(scan.composite).equals(b.subarray(after.composite)), 'changed composite')
      strictEqual(scan.records.length, after.records.length)
      for (const [i, r] of scan.records.entries()) {
        const next = after.records[i]
        ok(
          src.subarray(r.dataStart, r.dataEnd).equals(b.subarray(next.dataStart, next.dataEnd)),
          'changed channel',
        )
        const meta = (bytes, rec) =>
          metadataEntries(
            bytes,
            rec.blocks.find((t) => t.key === 'shmd'),
          ).filter((e) => e.key !== 'mlst')
        const a = meta(src, r),
          saved = meta(b, next)
        strictEqual(a.length, saved.length)
        for (let i = 0; i < a.length; i++) ok(a[i].raw.equals(saved[i].raw), 'metadata ' + a[i].key)
      }
    }
    const saved = resources(b, after)
    for (const r of resources(src, scan)) {
      if (r.id < 4000 || r.id >= 5000 || ['mani', 'mfri'].includes(r.payload.subarray(0, 4).toString()))
        continue
      ok(
        saved.some((t) => t.id === r.id && r.payload.equals(t.payload)),
        'altered adjacent plug-in',
      )
    }
    result.ok = true
  } catch (e) {
    result.error = e.message.slice(0, 350)
  }
  return result
}
runCorpus(measure)
