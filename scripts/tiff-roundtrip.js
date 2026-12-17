import { openDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { saveTiff } from '../core/tiff-write.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { runCorpus } from './corpus.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'

const folder = process.env.PHOTOSUPER_VERIFY_DIR
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const source = readFileSync(file)
    const d = openDocument(source)
    const key = createHash('sha256').update(row.file).digest('hex')
    if (d.mode === 'Duotone') {
      row.separated = key + '-inks.psd'
      edit(d, { op: 'convertMode', mode: 'Multichannel', flatten: true })
      const plates = saveDocument(d)
      verifySaved(d, plates)
      if (folder) writeFileSync(join(folder, row.separated), plates)
    }
    row.depth = d.depth
    row.mode = d.mode
    row.psb = d.psb
    if (d.compositeIncomplete || d.versionInfo?.hasRealMergedData === false) row.rebuilt = true
    row.layers = row.separated ? 0 : scanPSD(source).records.length
    row.channels = d.plates?.length || 0
    const n = parseInt(key.slice(0, 6), 16)
    const opts = {
      compression: ['zip', 'lzw', 'packbits', 'none'][n % 4],
      layout: n & 8 ? 'planar' : 'chunky',
      ...(n & 4 && d.width * d.height >= 4096 ? { tileSize: 64 } : { rowsPerStrip: 128 }),
    }
    row.items = []
    for (const byteOrder of ['big', 'little']) {
      const name = key + '-' + byteOrder + '.tif'
      const item = { name, byteOrder }
      row.items.push(item)
      try {
        const data = saveTiff(d, { ...opts, byteOrder })
        const back = openDocument(data)
        item.bytes = data.length
        item.identical = saveTiff(back) === data
        if (folder) writeFileSync(join(folder, name), data)
        if (!back.fixedChannels) {
          edit(back, { op: 'layer', name: 'TIFF 验证' })
          const modified = saveDocument(back)
          verifySaved(back, modified)
          item.editable = true
        }
      } catch (e) {
        item.error = e.message
      }
    }
  } catch (e) {
    row.error = e.message
  }
  return row
})
