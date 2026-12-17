import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import { openDocument, saveDocument } from '../core/document.js'
import { compileAction } from '../core/action-sequence.js'
import { trial } from '../app/canvas-actions.js'
import { verifySaved } from '../core/audit.js'

const dir = process.env.PHOTOSUPER_VERIFY_DIR
const program = {
  name: 'Label',
  version: 1,
  steps: [
    { disabled: true, operation: { op: 'layer', name: 'Skipped' } },
    { operation: { op: 'rect', x: 0, y: 0, width: 6, height: 5, color: '#ed7148' } },
    { operation: { op: 'set', id: '$2', opacity: 0.6, name: { $param: 'label', default: 'Chip' } } },
    {
      operation: {
        op: 'text',
        name: 'Version',
        text: { $param: 'message', default: 'Edition' },
        size: 11,
        x: 1,
        y: 9,
        color: '#443355',
      },
    },
    { operation: { op: 'group', name: 'Action result', ids: ['$2', '$4'] } },
  ],
}
async function measure(path) {
  const row = { file: relative(process.cwd(), path) }
  try {
    const d = openDocument(readFileSync(path))
    if (d.fixedChannels) return { ...row, skipped: 'fixed' }
    row.mode = d.mode
    row.depth = d.depth
    const id = createHash('sha256').update(path).digest('hex')
    row.params = { label: 'Label ' + id.slice(0, 6), message: 'Proof ' + id.slice(6, 12) }
    const { ops } = compileAction(program, d, { params: row.params })
    const { doc } = await trial(JSON.stringify(ops), d, { action: true })
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    row.name = id + (d.psb ? '.psb' : '.psd')
    if (dir) writeFileSync(join(dir, row.name), bytes, { flag: 'wx' })
  } catch (e) {
    row.error = e.message
  }
  return row
}
await runCorpus(measure)
