// Compare external ASL inputs with the exact library copy, the applied
// style in a PSD and an independent single-style export from that PSD.
import '../cli/engine.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { relative, join } from 'node:path'
import assert from 'node:assert/strict'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { readASL, writeASL, stylesFromLayers } from '../core/style-library.js'
import { verifySaved } from '../core/audit.js'
import { sampleStyle } from '../core/style-preview.js'

const folder = process.env.PHOTOSUPER_VERIFY_DIR
for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file)
  const library = readASL(bytes)
  assert(Buffer.from(writeASL(library)).equals(bytes))
  const root = createHash('sha256').update(bytes).digest('hex')
  for (const [index, style] of library.entries.entries()) {
    const name = root + '-' + index
    const row = { file: relative(process.cwd(), file), index, name }
    try {
      assert(!style.error, style.error)
      const d = createDocument(150, 110, '#243750')
      const id = applyOperation(d, {
        op: 'rect',
        x: 27,
        y: 23,
        width: 96,
        height: 64,
        color: '#e97542',
        name: style.name,
      })
      applyOperation(d, { op: 'layerStyle', action: 'apply', id, index, library })
      const result = saveDocument(d)
      const saved = verifySaved(d, result)
      const out = writeASL(stylesFromLayers(saved, [saved.layers.at(-1)]))
      const lib = readASL(out)
      assert(!lib.entries[0].error)
      const copy = applyOperation(saved, { op: 'layer' })
      applyOperation(saved, { op: 'layerStyle', action: 'apply', library: lib, id: copy })
      verifySaved(saved, saveDocument(saved))
      sampleStyle(lib, 0)
      if (folder) {
        writeFileSync(join(folder, name + '.psd'), result, { flag: 'wx' })
        writeFileSync(join(folder, name + '.asl'), out, { flag: 'wx' })
      }
      row.ok = true
    } catch (e) {
      row.error = e.message.slice(0, 200)
    }
    console.log(JSON.stringify(row))
  }
}
