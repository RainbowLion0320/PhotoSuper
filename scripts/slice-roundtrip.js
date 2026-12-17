import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { openDocument, saveDocument, applyOperation, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { packSlices } from '../core/slice-record.js'
import { userSlices } from '../core/slice-layout.js'
import { describeSlices } from '../core/slices.js'
import { runCorpus } from './corpus.js'
const out = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const result = { file: relative(process.cwd(), file) }
  try {
    const b = readFileSync(file),
      scan = scanPSD(b),
      d = openDocument(b)
    const r = resources(b, scan).find((r) => r.standard && r.id === 1050)
    if (r) {
      const source = d.sliceSource
      ok(source, d.sliceWarning)
      ok(r.payload.equals(packSlices(source.group, source)), 'Unchanged resource encoding differs')
      result.identity = true
    }
    result.old = userSlices(d).length
    const prior = userSlices(d).map((s) => s._raw?.row?.raw)
    const l = flatten(d.layers).find(
      (l) => l.id > 0 && l.canvas && !l.children && l.source != null && scan.records[l.source]?.id === l.id,
    )
    const w = Math.max(1, Math.min(45, Math.floor(d.width * 0.4))),
      h = Math.max(1, Math.min(48, Math.floor(d.height * 0.6)))
    applyOperation(d, {
      op: 'slice',
      action: 'add',
      name: '测试 · www',
      x: 0,
      y: 0,
      width: w,
      height: h,
      url: 'https://example.com/?a=1&b=2',
      target: '_blank',
      altTag: '图像',
      message: 'Read more',
      baseName: '我的版面',
    })
    if (d.width > w)
      applyOperation(d, {
        op: 'slice',
        action: 'add',
        name: 'Caption',
        x: w,
        y: 0,
        width: d.width - w,
        height: h,
        type: 'noImage',
        cellText: 'Left < & >',
        cellTextIsHTML: false,
        background: '#63ced8',
      })
    if (l && !d.fixedChannels) {
      applyOperation(d, { op: 'slice', action: 'fromLayer', id: l.id, name: 'Source' })
      result.layer = true
    }
    const bytes = saveDocument(d),
      saved = verifySaved(d, bytes),
      after = scanPSD(bytes)
    strictEqual(saved.sliceSource.version, d.sliceSource?.version || 6)
    ok(b.subarray(scan.layerMask).equals(bytes.subarray(after.layerMask)), 'Layer or composite bytes changed')
    for (const [i, raw] of prior.entries())
      if (raw) ok(raw.equals(userSlices(saved)[i]._raw.row.raw), 'Untouched slice descriptor changed')
    const filename = createHash('sha256').update(file).digest('hex').slice(0, 22) + (d.psb ? '.psb' : '.psd')
    result.version = saved.sliceSource.version
    result.ref = describeSlices(saved)
    if (out) writeFileSync(join(out, filename), bytes, { flag: 'wx' })
    result.filename = filename
    result.ok = true
  } catch (e) {
    result.error = e.message.slice(0, 260)
  }
  return result
}
runCorpus(measure)
