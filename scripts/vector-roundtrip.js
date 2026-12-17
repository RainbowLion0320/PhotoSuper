// Exercise all unlocked fills and standalone vector masks per document, then
// add a saved path and verify the resource-only change preserves layer streams.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { flatten, openDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { runCorpus } from './corpus.js'
const outDir = process.env.PHOTOSUPER_VERIFY_DIR
const vectors = (d) => flatten(d.layers).filter((l) => (l.vectorFill || l.vectorMask) && !l.locked)
const tagBytes = (b, r) => b.subarray(r.start, r.end)
function measure(file) {
  const result = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('File exceeds decoder limit')
    const b = readFileSync(file),
      d = openDocument(b),
      scan = scanPSD(b),
      L = vectors(d)
    result.count = L.length
    if (!L.length) return result
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    function keep(op, bytes) {
      result[op] = true
      if (outDir) {
        const leaf = key + '-' + op + (d.psb ? '.psb' : '.psd')
        writeFileSync(join(outDir, leaf), bytes, { flag: 'wx' })
        result[op + 'File'] = leaf
      }
    }
    result.changes = []
    for (const l of L) {
      const stroke = !!l.vectorMask?.paths?.length
      if (l.vectorFill)
        applyOperation(d, {
          op: 'editShape',
          id: l.id,
          color: '#51bc80',
          ...(stroke ? { strokeColor: '#fafafa', strokeWidth: 2.25, join: 'round' } : {}),
        })
      else applyOperation(d, { op: 'vectorMask', id: l.id, action: 'options', invert: !l.vectorMask.invert })
      result.changes.push({
        id: scan.records[l.source].id,
        source: l.source,
        fill: !!l.vectorFill,
        stroke: !!l.vectorFill && stroke,
        paths: l.vectorMask?.paths?.length,
      })
    }
    const saved = saveDocument(d),
      re = verifySaved(d, saved),
      after = scanPSD(saved)
    ok(re.compatibility.editable, 'readonly')
    strictEqual(vectors(re).length, L.length)
    for (const { source, fill, stroke } of result.changes) {
      const a = scan.records[source],
        c = after.records[source]
      for (const block of a.blocks) {
        if (['SoCo', 'GdFl', 'PtFl', 'vscg', 'vmsk', 'vsms', 'vstk'].includes(block.key)) continue
        ok(
          c.blocks.some((t) => t.key === block.key && tagBytes(b, block).equals(tagBytes(saved, t))),
          'lost ' + block.key,
        )
      }
      for (const ch of a.channels) {
        if ((fill && ch.id >= -1) || (ch.id === -2 && !fill)) continue
        const copy = c.channels.find((r) => r.id === ch.id)
        ok(copy && tagBytes(b, ch).equals(tagBytes(saved, copy)), 'changed channel ' + ch.id)
      }
      if (stroke) ok(c.keys.includes('vstk'), 'missing stroke')
    }
    keep('paint', saved)
    const old = re.savedPaths?.length || 0
    applyOperation(re, {
      op: 'path',
      action: 'save',
      name: '外轮廓 🎨',
      kind: 'ellipse',
      x: 0,
      y: 0,
      width: d.width,
      height: d.height,
    })
    applyOperation(re, { op: 'path', action: 'clip', index: old, flatness: 1.25 })
    const path = saveDocument(re),
      last = verifySaved(re, path),
      final = scanPSD(path)
    strictEqual(last.savedPaths.at(-1).name, '外轮廓 🎨')
    strictEqual(last.clippingPath.name, '外轮廓 🎨')
    ok(
      Buffer.from(saved.subarray(after.composite)).equals(path.subarray(final.composite)),
      'changed merged pixels',
    )
    ok(
      Buffer.from(saved.subarray(after.recordStart, after.recordEnd)).equals(
        path.subarray(final.recordStart, final.recordEnd),
      ),
      'changed layer stream',
    )
    keep('path', path)
  } catch (error) {
    result.error = error.message.slice(0, 300)
  }
  return result
}
runCorpus(measure)
