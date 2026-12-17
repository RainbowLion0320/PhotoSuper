import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { openDocument, saveDocument, applyOperation as edit, inspectDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { defaultInks } from '../core/duotone.js'
import { runCorpus } from './corpus.js'

const root = process.env.PHOTOSUPER_VERIFY_DIR
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const d = openDocument(readFileSync(file))
    row.extra = d.plates?.length || 0
    row.key = createHash('sha256').update(row.file).digest('hex')
    row.ext = d.psb ? '.psb' : '.psd'
    const op = { op: 'convertMode', mode: 'Duotone' }
    if (d.mode !== 'Duotone')
      edit(d, {
        ...op,
        flatten: true,
        depth: 8,
        inks: defaultInks.slice(0, 1 + (parseInt(row.key[0], 16) % 4)),
      })
    else row.native = true
    const save = (tag) => {
      const bytes = saveDocument(d)
      verifySaved(d, bytes)
      if (root) writeFileSync(join(root, row.key + '-' + tag + row.ext), bytes)
    }
    row.inks = inspectDocument(d).duotone.inks
    save('duo')
    const inks = inspectDocument(d).duotone.inks
    inks[0].curve[6] = 48.5
    edit(d, { ...op, inks })
    save('curve')
    edit(d, { op: 'convertMode', mode: 'Multichannel', depth: 16, flatten: true })
    save('multi')
    edit(d, { op: 'convertMode', mode: 'RGB', depth: 8 })
    edit(d, { op: 'layer', name: 'Back to RGB' })
    verifySaved(d, saveDocument(d))
    row.ok = true
  } catch (e) {
    row.error = e.message
  }
  return row
})
