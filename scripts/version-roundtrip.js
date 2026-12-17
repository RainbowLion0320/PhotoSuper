// Convert the outer PSD/PSB, check all native bodies, edit the converted
// file and save it back to the input version. Never replace the source.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual, deepStrictEqual } from 'node:assert'
import { runCorpus } from './corpus.js'
import { openDocument, flatten, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { convertVersion } from '../core/psd-version.js'
const folder = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('file too large')
    const bytes = readFileSync(file),
      a = scanPSD(bytes)
    const doc = openDocument(bytes)
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    const output = saveDocument(doc, { psb: !a.psb }),
      b = scanPSD(output)
    row.psb = a.psb
    row.depth = a.depth
    row.identity = bytes.equals(convertVersion(output, a.psb))
    row.incomplete = !!doc.compositeIncomplete
    strictEqual(b.psb, !a.psb)
    const body = (x, y) => ok(bytes.subarray(x.data, x.end).equals(output.subarray(y.data, y.end)), x.key)
    ok(bytes.subarray(6, a.layerMask).equals(output.subarray(6, b.layerMask)), 'header or image resources')
    deepStrictEqual(a.globalKeys, b.globalKeys)
    for (const [i, t] of a.globalBlocks.entries())
      if (!['Layr', 'Lr16', 'Lr32'].includes(t.key)) body(t, b.globalBlocks[i])
    strictEqual(a.records.length, b.records.length)
    row.layers = b.records.length
    row.tags = b.globalKeys.length
    for (const [i, r] of a.records.entries()) {
      const t = b.records[i]
      strictEqual(r.name, t.name)
      deepStrictEqual(r.keys, t.keys)
      for (const [j, k] of r.blocks.entries()) body(k, t.blocks[j])
      row.tags += r.keys.length
    }
    const save = (data, name, large) => {
      row[name] = key + '-' + name + (large ? '.psb' : '.psd')
      if (folder) writeFileSync(join(folder, row[name]), data, { flag: 'wx' })
    }
    save(output, 'converted', b.psb)
    const changed = verifySaved(doc, output)
    ok(changed.compatibility.editable, 'converted file is read only')
    const id = flatten(changed.layers).at(-1).id
    row.flat = !!changed.fixedChannels
    if (row.flat)
      applyOperation(changed, {
        op: 'fill',
        id,
        color: '#bb8811',
        selection: { x: 0, y: 0, width: 1, height: 1 },
      })
    else applyOperation(changed, { op: 'set', id, name: '换版 ✧' })
    const edited = saveDocument(changed, { psb: a.psb })
    save(edited, 'edited', a.psb)
    strictEqual(verifySaved(changed, edited).psb, a.psb)
    row.ok = true
  } catch (e) {
    row.error = e.message
    row.where = e.stack?.split('\n').slice(1, 4)
  }
  return row
}
runCorpus(measure)
