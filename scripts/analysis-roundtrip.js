import assert from 'node:assert/strict'
import { openDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { runCorpus } from './corpus.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
const folder = process.env.PHOTOSUPER_VERIFY_DIR
const same = (a, b) => Buffer.compare(a, b) === 0
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const bytes = readFileSync(file),
      d = openDocument(bytes),
      before = scanPSD(bytes)
    row.name = createHash('sha256').update(row.file).digest('hex') + (d.psb ? '.psb' : '.psd')
    row.notes = d.notes?.length || 0
    row.groups = d.countGroups?.length || 0
    row.samples = d.samplers?.length || 0
    const x = Math.floor(d.width / 2),
      y = Math.floor(d.height / 2)
    row.x = x
    row.y = y
    edit(d, {
      op: 'note',
      action: 'add',
      text: '图层检查\nProof',
      name: 'Review',
      author: 'Lin',
      color: '#ffbf40',
      x,
      y,
    })
    edit(d, {
      op: 'count',
      action: 'newGroup',
      name: '检查',
      color: '#3dd2ff',
      points: [
        { x: x + 0.5, y: y + 0.5 },
        { x: 0.5, y: 0.5 },
      ],
    })
    edit(d, { op: 'sampler', action: 'add', x: x + 0.5, y: y + 0.5 })
    edit(d, { op: 'measurement', action: 'scale', scale: { pixels: 10, length: 2, units: 'mm' } })
    edit(d, {
      op: 'measurement',
      action: 'ruler',
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 40 },
      ],
    })
    edit(d, { op: 'measurement', action: 'record', kind: 'ruler', label: '参考线' })
    const out = saveDocument(d),
      after = scanPSD(out)
    const b = verifySaved(d, out)
    assert.equal(b.measureLog.at(-1).row.length, 10)
    assert(same(bytes.subarray(before.composite), out.subarray(after.composite)))
    assert.equal(before.records.length, after.records.length)
    for (let i = 0; i < before.records.length; i++) {
      const a = before.records[i],
        b = after.records[i]
      assert(same(bytes.subarray(a.start, a.end), out.subarray(b.start, b.end)))
      assert(same(bytes.subarray(a.dataStart, a.dataEnd), out.subarray(b.dataStart, b.dataEnd)))
    }
    row.layers = after.records.length
    if (folder) writeFileSync(join(folder, row.name), out)
    row.ok = true
  } catch (e) {
    row.error = e.message
  }
  return row
})
