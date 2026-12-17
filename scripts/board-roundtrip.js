import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { strictEqual, ok } from 'node:assert'
import { openDocument, saveDocument, applyOperation, flatten, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { boardLayers } from '../core/artboard-guides.js'
import { describeBoard } from '../core/artboards.js'
import { boardDocument } from '../core/artboard-export.js'
import { runCorpus } from './corpus.js'
const out = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const result = { file: relative(process.cwd(), file), checks: [] }
  try {
    const src = readFileSync(file),
      d = openDocument(src)
    if (d.fixedChannels) {
      result.fixed = true
      return result
    }
    const old = scanPSD(src),
      prefix = createHash('sha256').update(file).digest('hex').slice(0, 22)
    function store(key, s) {
      const b = saveDocument(s),
        saved = verifySaved(s, b)
      const filename = prefix + '-' + key + (s.psb ? '.psb' : '.psd')
      const boards = boardLayers(saved).map((l) => [
        l.id,
        l.name,
        describeBoard(l),
        flatten(l.children).map((a) => a.name),
      ])
      const layers = flatten(saved.layers)
      const text = layers.filter((l) => l.text).map((l) => l.text.text)
      if (out) writeFileSync(join(out, filename), b, { flag: 'wx' })
      result.checks.push({ filename, boards, text, layers: layers.length })
      return b
    }
    const boards = boardLayers(d)
    result.existing = boards.length
    for (const l of boards) store('solo' + l.id, boardDocument(d, l.id))
    if (boards.length) {
      const copy = snapshot(d)
      const id = applyOperation(copy, {
        op: 'artboard',
        action: 'duplicate',
        id: boards[0].id,
        x: 10,
        y: 15,
        expand: false,
      })
      applyOperation(copy, { op: 'artboard', action: 'update', id, background: 'black' })
      applyOperation(copy, { op: 'artboard', action: 'layout', gap: 10 })
      store('layout', copy)
    }
    const id = applyOperation(d, {
      op: 'artboard',
      action: 'create',
      name: 'Test 画板',
      width: Math.min(d.width, 240),
      height: Math.min(d.height, 150),
      x: 0,
      y: 0,
      background: '#1793a2',
      expand: false,
    })
    applyOperation(d, { op: 'guide', action: 'layout', columns: 2, rows: 1, boardId: id, replace: false })
    const bytes = store('create', d),
      after = scanPSD(bytes)
    if (old.records.length) {
      strictEqual(old.records.length + 2, after.records.length)
      for (const [i, r] of old.records.entries()) {
        const next = after.records[i]
        ok(
          src.subarray(r.dataStart, r.dataEnd).equals(bytes.subarray(next.dataStart, next.dataEnd)),
          'channel data changed',
        )
        ok(src.subarray(r.start, r.end).equals(bytes.subarray(next.start, next.end)), 'source record changed')
      }
    }
    result.ok = true
  } catch (e) {
    result.error = e.message.slice(0, 260)
  }
  return result
}
runCorpus(measure)
