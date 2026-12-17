// Two independent edits per input, with byte-level checks for original payloads.
// Set PHOTOSUPER_VERIFY_DIR to a fresh directory to keep copies for a second reader.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import { ok, strictEqual } from 'node:assert'
import { runCorpus } from './corpus.js'
import { flatten, openDocument, saveDocument, applyOperation } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
const outDir = process.env.PHOTOSUPER_VERIFY_DIR
const section = (b, block) => b.subarray(block.start, block.end)
const name = '验证 🎨'
function measure(file) {
  const result = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw new Error('File exceeds decoder limit')
    const original = readFileSync(file),
      scan = scanPSD(original)
    Object.assign(result, {
      mode: scan.mode,
      depth: scan.depth,
      psb: scan.psb,
      records: scan.records.length,
      channels: scan.channels,
    })
    const model = openDocument(original)
    result.opened = true
    strictEqual(original.equals(saveDocument(model)), true, 'no-op changed bytes')
    result.identity = true
    if (!model.compatibility.editable) {
      result.blocked = model.compatibility.warnings
      return result
    }
    const target = flatten(model.layers).at(-1)
    if (!model.fixedChannels) applyOperation(model, { op: 'set', id: target.id, name })
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    for (const op of model.fixedChannels ? ['paint'] : ['rename', 'add']) {
      if (op === 'add')
        applyOperation(model, {
          op: 'rect',
          name: 'Added',
          x: 0,
          y: 0,
          width: Math.min(2, model.width),
          height: Math.min(2, model.height),
          color: '#aabbcc',
        })
      if (op === 'paint')
        applyOperation(model, {
          op: 'fill',
          id: target.id,
          color: '#aabbcc',
          selection: { x: 0, y: 0, width: 1, height: 1 },
        })
      const saved = saveDocument(model)
      const reopened = verifySaved(model, saved)
      ok(reopened.compatibility.editable, 'reopened document became locked')
      const test = scanPSD(saved)
      if (op !== 'paint')
        strictEqual(
          test.records.length,
          Math.max(1, scan.records.length) + Number(op === 'add'),
          'record count',
        )
      if (op === 'rename' && scan.records.length)
        ok(
          original.subarray(scan.composite).equals(saved.subarray(test.composite)),
          'rename changed merged data',
        )
      for (const [i, r] of scan.records.entries()) {
        const a = test.records[i]
        strictEqual(r.id, a.id, 'layer id')
        ok(
          original.subarray(r.dataStart, r.dataEnd).equals(saved.subarray(a.dataStart, a.dataEnd)),
          'channel payload',
        )
        if (i !== target.source) ok(section(original, r).equals(section(saved, a)), 'unmodified record')
        else {
          strictEqual(a.name, name, 'unicode rename')
          for (const b of r.blocks)
            if (b.key !== 'luni') {
              ok(
                a.blocks.some((t) => t.key === b.key && section(original, b).equals(section(saved, t))),
                'lost ' + b.key,
              )
            }
        }
      }
      for (const b of scan.globalBlocks)
        if (b !== scan.active && !['Mtrn', 'Mt16', 'Mt32'].includes(b.key)) {
          ok(
            test.globalBlocks.some((t) => t.key === b.key && section(original, b).equals(section(saved, t))),
            'lost document ' + b.key,
          )
        }
      result[op] = true
      if (outDir) {
        const leaf = key + '-' + op + (model.psb ? '.psb' : '.psd')
        writeFileSync(join(outDir, leaf), saved, { flag: 'wx' })
        result[op + 'File'] = leaf
      }
    }
  } catch (e) {
    result.error = e.message
  }
  return result
}
runCorpus(measure)
