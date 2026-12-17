// Two independent paths per file, one edits every type layer and the other
// changes the membership of the global editor and path arrays.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import { ok, strictEqual, deepStrictEqual } from 'node:assert'
import { runCorpus } from './corpus.js'
import { flatten, openDocument, saveDocument, applyOperation, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { typeOptions } from '../core/text-style.js'
const outDir = process.env.PHOTOSUPER_VERIFY_DIR
const getLayers = (d) => flatten(d.layers).filter((l) => l.type === 'text')
const points = [0, 0, 20, -36, 260, -36, 320, 0]
const suffix = ' 校样🎨'
function measure(file) {
  const result = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('File exceeds decoder limit')
    const original = readFileSync(file),
      doc = openDocument(original),
      L = getLayers(doc)
    result.count = L.length
    if (!L.length) return result
    result.hasGlobal = !!doc.txtCache
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    for (const op of ['style', 'membership']) {
      const d = snapshot(doc)
      const remove = Math.floor(L.length / 2)
      if (op === 'style') {
        for (const l of L) {
          const text = l.text.text + suffix
          applyOperation(d, {
            op: 'editText',
            id: l.id,
            text,
            spans: [
              {
                start: text.length - suffix.length,
                end: text.length,
                color: '#e35d77',
                size: 21,
                bold: true,
              },
            ],
          })
        }
      } else {
        applyOperation(d, { op: 'text', text: '新增 Path', font: 'ArialMT', size: 18, path: { points } })
        applyOperation(d, { op: 'delete', id: L[remove].id })
        result.removed = remove
      }
      const saved = saveDocument(d),
        after = verifySaved(d, saved)
      const re = getLayers(after)
      strictEqual(re.length, L.length)
      if (result.hasGlobal || op === 'membership') ok(after.textDocument, 'Lost global engine')
      const refs = getLayers(d)
      for (const [i, l] of refs.entries()) {
        const r = re[i]
        if (l.source != null) {
          const old = L.find((a) => a.id === l.id)
          if (doc.reservedIds?.has(old.id)) strictEqual(old.id, r.id, 'layer ID changed')
          deepStrictEqual(
            r.text.textPath?.bezierCurve?.controlPoints,
            old.text.textPath?.bezierCurve?.controlPoints,
            'Original frame data changed',
          )
          deepStrictEqual(r.text.transform, old.text.transform, 'Original matrix changed')
          if (op === 'style') {
            const e = typeOptions(r.text, r.text.text.length - 1)
            strictEqual(e.color.toLowerCase(), '#e35d77')
            strictEqual(e.size, 21)
            ok(e.bold, 'bold missing')
          } else {
            deepStrictEqual(r.text.styleRuns, old.text.styleRuns, 'Untouched style runs changed')
            deepStrictEqual(
              r.text.paragraphStyleRuns,
              old.text.paragraphStyleRuns,
              'Untouched paragraph styles changed',
            )
          }
        } else deepStrictEqual(r.text.textPath?.bezierCurve?.controlPoints, points, 'Missing new path')
      }
      result[op] = true
      if (outDir) {
        const leaf = key + '-' + op + (doc.psb ? '.psb' : '.psd')
        writeFileSync(join(outDir, leaf), saved, { flag: 'wx' })
        result[op + 'File'] = leaf
      }
    }
  } catch (e) {
    result.error = e.message.slice(0, 500)
  }
  return result
}
runCorpus(measure)
