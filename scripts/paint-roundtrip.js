// Exercise pressure, symmetry, overlapping clone and color retouch on
// existing files. The independent reader verifies source channel bytes.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { ok } from 'node:assert'
import { runCorpus } from './corpus.js'
import { applyOperation as apply, saveDocument, openDocument, locate } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const output = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    ok(statSync(file).size <= 512 * 1024 * 1024)
    const d = openDocument(readFileSync(file)),
      { width: w, height: h } = d
    ok(d.compatibility.editable)
    row.fixed = !!d.fixedChannels
    const id = row.fixed ? d.layers[0].id : apply(d, { op: 'layer', name: 'Touchup' })
    const size = Math.max(1, Math.min(66, Math.min(w, h) / 4))
    const x = Math.floor(w * 0.28),
      y = Math.floor(h * 0.36)
    apply(d, {
      op: 'stroke',
      id,
      size,
      color: '#759cbd',
      points: [
        [x + 0.5, y + 0.5, 0.75],
        [x + size * 0.5, y + 0.5, 1],
      ],
      brush: {
        pressureSize: true,
        pressureOpacity: true,
        symmetry: 'vertical',
        hardness: 0.43,
        spacing: 0.14,
        flow: 0.58,
      },
    })
    apply(d, {
      op: 'retouch',
      kind: 'clone',
      id,
      size,
      points: [[x, Math.min(h - 1, y + size * 0.71)]],
      source: [x, y],
      angle: 18,
      scaleY: 1.3,
    })
    apply(d, {
      op: 'retouch',
      kind: 'burn',
      id,
      size,
      range: 'all',
      strength: 0.44,
      points: [[x, y]],
      brush: { hardness: 0.2 },
    })
    const data = saveDocument(d)
    verifySaved(d, data)
    if (!row.fixed) {
      const canvas = locate(d, id).l.canvas
      const a = canvas.getContext('2d').getImageData(0, 0, w, h).data
      const alpha = new Uint8Array(w * h)
      for (let i = 0; i < alpha.length; i++) alpha[i] = a[i * 4 + 3]
      row.alpha = createHash('sha256').update(alpha).digest('hex')
    }
    row.name = createHash('sha256').update(file).digest('hex').slice(0, 24) + (d.psb ? '.psb' : '.psd')
    if (output) writeFileSync(join(output, row.name), data, { flag: 'wx' })
    row.ok = true
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
