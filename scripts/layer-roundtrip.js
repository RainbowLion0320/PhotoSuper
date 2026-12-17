// Exercise native layer tags with independent layer-channel and merged checks.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { runCorpus } from './corpus.js'
import { applyOperation, flatten, saveDocument, openDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

const output = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    ok(statSync(file).size <= 512 * 1024 * 1024)
    const original = readFileSync(file),
      d = openDocument(original),
      scan = scanPSD(original)
    ok(d.compatibility.editable)
    if (d.fixedChannels) {
      row.fixed = true
      return row
    }
    const all = flatten(d.layers),
      targets = all.length === 1 ? all : [all[0], all.at(-1)]
    const ids = targets.map((l) => l.id)
    applyOperation(d, {
      op: 'layerOptions',
      ids,
      label: 'green',
      protect: { position: true },
      link: ids.length === 2 ? 'link' : undefined,
    })
    if (ids.length === 2) applyOperation(d, { op: 'layerOptions', id: ids[0], link: 'disable' })
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    row.indices = targets.map((v) => v.source ?? 0)
    const free = all.findLast((l) => !l.locked)
    for (const phase of ['props', 'blend']) {
      if (phase === 'blend') {
        if (!free) continue
        row.blendIndex = free.source ?? 0
        applyOperation(d, {
          op: 'blending',
          id: free.id,
          blendIf: [{ channel: 0, source: [13, 44, 229, 245], underlying: [0, 36, 210, 255] }],
          knockout: 'deep',
          blendInteriorElements: true,
          transparencyShapesLayer: false,
        })
      }
      const saved = saveDocument(d),
        next = scanPSD(saved)
      const reopened = verifySaved(d, saved)
      strictEqual(next.records.length, Math.max(1, scan.records.length))
      if (phase === 'props' && scan.records.length)
        ok(original.subarray(scan.composite).equals(saved.subarray(next.composite)), 'merged was changed')
      for (const [i, before] of scan.records.entries()) {
        const r = next.records[i]
        strictEqual(before.id, r.id)
        ok(
          original.subarray(before.dataStart, before.dataEnd).equals(saved.subarray(r.dataStart, r.dataEnd)),
          'channel bytes',
        )
        const keys = new Set(['lclr', 'lspf', 'knko', 'infx', 'tsly'])
        for (const [j, t] of before.blocks.entries()) {
          if (keys.has(t.key)) continue
          const tag = r.blocks[j]
          ok(
            tag.key === t.key && original.subarray(t.start, t.end).equals(saved.subarray(tag.start, tag.end)),
            'changed adjacent tag ' + t.key,
          )
        }
      }
      ok(reopened.compatibility.editable)
      row[phase] = true
      if (output) {
        const name = key + '-' + phase + (d.psb ? '.psb' : '.psd')
        writeFileSync(join(output, name), saved, { flag: 'wx' })
        row[phase + 'File'] = name
      }
    }
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
