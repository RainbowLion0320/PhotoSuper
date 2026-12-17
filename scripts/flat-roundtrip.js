import { openDocument, saveDocument, snapshot, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { writeAct, currentTable } from '../core/color-table.js'
import { runCorpus } from './corpus.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

const folder = process.env.PHOTOSUPER_VERIFY_DIR
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file), items: [] }
  try {
    const d = openDocument(readFileSync(file))
    const key = createHash('sha256').update(row.file).digest('hex'),
      seed = parseInt(key.slice(0, 7), 16)
    const name = (k) => key + '-' + k + (d.psb ? '.psb' : '.psd')
    row.depth = d.depth
    row.mode = d.mode
    row.extra = d.plates?.length || 0
    if (d.compositeIncomplete || d.versionInfo?.hasRealMergedData === false) row.rebuilt = true
    for (const parameters of [
      {
        mode: 'Indexed',
        colors: 128,
        paletteMethod: ['adaptive', 'perceptual', 'selective'][seed % 3],
        dithering: ['diffusion', 'pattern', 'noise', 'none'][seed % 4],
      },
      {
        mode: 'Bitmap',
        dithering: ['threshold', 'halftone', 'diffusion', 'pattern', 'noise'][seed % 5],
        dropChannels: true,
      },
      { mode: 'Multichannel', depth: d.depth > 8 ? 16 : 8 },
    ]) {
      const doc = snapshot(d),
        op = { op: 'convertMode', ...parameters, flatten: true }
      const v = { op, name: name(op.mode) }
      row.items.push(v)
      try {
        edit(doc, op)
        const bytes = saveDocument(doc)
        const reread = verifySaved(doc, bytes)
        v.channels = reread.plates?.length || 0
        if (folder) writeFileSync(join(folder, v.name), bytes)
        if (op.mode === 'Indexed') {
          const table = currentTable(reread)
          v.colors = table.palette.length
          v.alpha = table.transparent
          v.act = key + '.act'
          v.modified = name('change')
          edit(reread, { op: 'colorTable', changes: [{ index: 0, color: '#390db4' }] })
          if (folder) {
            writeFileSync(join(folder, v.act), writeAct(table))
            writeFileSync(join(folder, v.modified), saveDocument(reread))
          }
        }
        edit(doc, { op: 'convertMode', mode: 'RGB', depth: 8 })
        edit(doc, { op: 'layer', name: 'Back to RGB' })
        verifySaved(doc, saveDocument(doc))
        v.edited = true
      } catch (error) {
        v.error = error.message
      }
    }
  } catch (error) {
    row.error = error.message
  }
  return row
})
