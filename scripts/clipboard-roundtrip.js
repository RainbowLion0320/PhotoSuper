// Paste stacks across documents, alternating new and saved destinations.
// Different document-local resource IDs must never alias the originals.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import {
  applyOperation as act,
  createDocument,
  openDocument,
  saveDocument,
  flatten,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('file too large')
    const d = openDocument(readFileSync(file))
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    row.reopened = parseInt(key[0], 16) % 2 === 0
    row.cross = process.env.PHOTOSUPER_CROSS_VERSION === '1'
    const options = { psb: row.cross ? !d.psb : d.psb, mode: d.mode, depth: d.depth }
    row.merged = !!d.fixedChannels || d.mode === 'Duotone'
    if (row.merged) {
      options.mode = 'RGB'
      options.depth = Math.max(8, d.depth)
    }
    const base = createDocument(d.width, d.height, '#513320', options)
    const dest = row.reopened ? openDocument(saveDocument(base)) : base
    const data = {}
    const ids = d.layers.flatMap((l) => (l.artboard ? l.children.map((a) => a.id) : [l.id]))
    row.boards = d.layers.filter((l) => l.artboard).length
    row.merged ||= !ids.length
    act(d, { op: 'copy', ids, merged: row.merged }, data)
    const receipt = {}
    act(dest, { op: 'paste', mode: 'inPlace', receipt }, data)
    row.layers = flatten(dest.layers).length - 1
    row.name = key + (dest.psb ? '.psb' : '.psd')
    const bytes = saveDocument(dest)
    if (process.env.PHOTOSUPER_VERIFY_DIR)
      writeFileSync(join(process.env.PHOTOSUPER_VERIFY_DIR, row.name), bytes, { flag: 'wx' })
    verifySaved(dest, bytes)
    row.ok = true
  } catch (e) {
    row.error = e.message
    row.where = e.stack?.split('\n').slice(1, 4)
  }
  return row
}
runCorpus(measure)
