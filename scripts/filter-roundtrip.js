// Separate from filter-compare.js. Here we intentionally reuse imported
// results when changing visibility, masks and blending without changing
// the underlying formula. Compare the original and edited layer data.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import {
  applyOperation as edit,
  openDocument,
  flatten,
  saveDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

function measure(file) {
  const row = { file: relative(process.cwd(), file), changes: [] }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('file too large')
    const input = readFileSync(file)
    const scan = scanPSD(input)
    if (!scan.globalBlocks.some((t) => ['FEid', 'FXid', 'FELS'].includes(t.key))) return row
    const doc = openDocument(input)
    const layers = flatten(doc.layers).filter(
      (l) => l.placedLayer?.filter?.enabled && l.filterInput && l.canvas,
    )
    if (!layers.length) return row
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    function save(stage, d) {
      const name = key + '-' + stage + (doc.psb ? '.psb' : '.psd')
      row[stage] = name
      const bytes = saveDocument(d)
      if (process.env.PHOTOSUPER_VERIFY_DIR)
        writeFileSync(join(process.env.PHOTOSUPER_VERIFY_DIR, name), bytes, { flag: 'wx' })
      verifySaved(d, bytes)
    }
    const stack = snapshot(doc),
      split = snapshot(doc),
      blend = snapshot(doc)
    for (const l of layers) {
      const id = l.id,
        f = l.placedLayer.filter
      const change = { id, source: l.source, count: f.list.length, linked: !f.maskLinked }
      row.changes.push(change)
      edit(stack, { op: 'smartFilter', id, action: 'stack', enabled: false })
      edit(stack, { op: 'smartFilter', id, action: 'stack', enabled: true, maskLinked: change.linked })
      const after = locate(stack, id).l
      if (after.canvas !== l.canvas || after.left !== l.left || after.top !== l.top)
        throw Error('restored output differs')
      edit(split, {
        op: 'filterMask',
        id,
        action: 'fill',
        value: 0,
        selection: { x: 0, y: 0, width: Math.ceil(doc.width / 2), height: doc.height },
      })
      const active = f.list.filter((i) => i.enabled !== false && i.opacity !== 0)
      if (active.length === 1) {
        change.index = f.list.indexOf(active[0])
        change.opacity = (active[0].opacity ?? 1) * 0.5
        edit(blend, { op: 'smartFilter', id, action: 'update', index: change.index, opacity: change.opacity })
      }
    }
    save('stack', stack)
    save('split', split)
    save('blend', blend)
    row.ok = true
  } catch (e) {
    row.error = e.message
    row.where = e.stack?.split('\n').slice(1, 4)
  }
  return row
}
runCorpus(measure)
