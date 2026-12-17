// Exercise unrelated source documents through the actual splice writer.
// PHOTOSUPER_VERIFY_DIR must point to a fresh directory for independent checks.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { ok, strictEqual } from 'node:assert'
import { runCorpus } from './corpus.js'
import { openDocument, saveDocument, snapshot, applyOperation, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

const output = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('decoder limit')
    const input = readFileSync(file)
    const doc = openDocument(input)
    ok(doc.compatibility.editable, 'protected')
    const { width: w, height: h } = doc
    const crop = {
      op: 'crop',
      x: Math.floor(w / 6),
      y: Math.floor(h / 7),
      width: Math.max(1, Math.floor(w * 0.75)),
      height: Math.max(1, Math.floor(h * 0.77)),
    }
    const rotate = { op: 'rotateCanvas', angle: 90 }
    const resize = {
      op: 'imageSize',
      width: Math.max(1, Math.floor(w * 0.65)),
      height: Math.max(1, Math.floor(h * 0.65)),
      resolution: 300,
      interpolation: doc.fixedChannels ? 'nearest' : 'area',
    }
    Object.assign(row, {
      mode: doc.mode,
      depth: doc.depth,
      psb: doc.psb,
      original: [w, h],
      count: flatten(doc.layers).length,
      cropRect: [crop.x, crop.y, crop.width, crop.height],
      rotatedSize: [h, w],
      resizedSize: [resize.width, resize.height],
      exact: !!(doc.composite && !doc.recompose && !doc.fixedChannels),
    })
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    for (const [action, op] of Object.entries({ crop, rotate, resize })) {
      try {
        const copy = snapshot(doc)
        applyOperation(copy, op)
        const saved = saveDocument(copy)
        const reopened = verifySaved(copy, saved)
        const scan = scanPSD(saved)
        ok(reopened.compatibility.editable, 'locked after save')
        strictEqual(scan.width, copy.width, 'header width')
        strictEqual(scan.height, copy.height, 'header height')
        strictEqual(flatten(reopened.layers).length, row.count, 'layer count')
        if (action === 'resize') strictEqual(reopened.resolution, 300, 'resolution')
        row[action] = true
        if (output) {
          const leaf = key + '-' + action + (doc.psb ? '.psb' : '.psd')
          writeFileSync(join(output, leaf), saved, { flag: 'wx' })
          row[action + 'File'] = leaf
        }
      } catch (e) {
        row[action + 'Error'] = e.message
      }
    }
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
