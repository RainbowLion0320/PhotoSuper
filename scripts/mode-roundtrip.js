import { readFileSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import { openDocument, applyOperation as act, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const directory = process.env.PHOTOSUPER_VERIFY_DIR
const requested = process.env.PHOTOSUPER_MODE
async function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    const d = openDocument(readFileSync(file))
    row.mode = d.mode
    row.depth = d.depth
    if (d.compositeIncomplete || d.versionInfo?.hasRealMergedData === false) row.rebuilt = true
    const key = createHash('sha256').update(row.file).digest('hex')
    const n = parseInt(key.slice(0, 8), 16)
    let mode = requested || ['CMYK', 'Lab', 'RGB', 'Grayscale'][n % 4]
    let depth =
      Number(process.env.PHOTOSUPER_DEPTH) ||
      (d.depth === 16
        ? 8
        : d.depth === 32
          ? 16
          : (mode === 'RGB' || mode === 'Grayscale') && n % 3 === 0
            ? 32
            : 16)
    if (mode === 'depth') {
      mode = d.fixedChannels ? 'RGB' : d.mode
      depth = d.depth === 16 ? 8 : 16
    }
    if (mode === 'space') {
      mode = d.mode === 'RGB' ? 'CMYK' : 'RGB'
      depth = Math.min(16, Math.max(8, d.depth))
    }
    row.op = { op: 'convertMode', mode, depth }
    if (['Indexed', 'Multichannel', 'Bitmap'].includes(mode)) row.op.flatten = true
    act(d, row.op)
    const out = saveDocument(d)
    const reopened = verifySaved(d, out)
    row.layers = flatten(reopened.layers).length
    row.extra = reopened.plates?.length ?? 0
    row.name = key + (d.psb ? '.psb' : '.psd')
    if (directory) writeFileSync(join(directory, row.name), out)
    if (!d.fixedChannels) {
      act(d, { op: 'layer', name: 'Reopen + Edit' })
      const check = verifySaved(d, saveDocument(d))
      if (check.layers.at(-1)?.name !== 'Reopen + Edit') throw Error('additional layer lost')
      row.edited = true
    }
  } catch (e) {
    row.error = e.message
  }
  return row
}
await runCorpus(measure)
