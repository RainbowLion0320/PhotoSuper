// Import a native patterned tile, add a PtFl layer and keep all preexisting
// pattern plates and original compressed channels for independent comparison.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import { openDocument, applyOperation as act, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { makePattern, writePAT, readPAT } from '../core/pattern-library.js'
import { documentPatterns } from '../core/pattern-tool.js'

const directory = process.env.PHOTOSUPER_VERIFY_DIR
const pixels = Uint8Array.from({ length: 15 * 8 * 4 }, (_, i) => i * 37 + 17)
const id = '981c0c81-0db1-4633-abc7-850f98a6859f'
const library = writePAT([makePattern(15, 8, pixels, '横纹 · Stripe', id)])
function measure(path) {
  const row = { file: relative(process.cwd(), path) }
  try {
    if (statSync(path).size > 512 * 1024 * 1024) throw Error('size')
    const d = openDocument(readFileSync(path))
    row.mode = d.mode
    row.depth = d.depth
    if (d.fixedChannels) return { ...row, skipped: 'fixed' }
    if (!d.compatibility.editable) throw Error('read only')
    const original = documentPatterns(d)
    row.original = original.length
    act(d, { op: 'pattern', action: 'import', bytes: library })
    if (original.length) verifySaved(d, saveDocument(d))
    act(d, {
      op: 'patternLayer',
      patternId: '@last',
      name: 'Stripe',
      x: 5,
      y: -7,
      angle: -15,
      scale: 1.75,
      linked: false,
    })
    const bytes = saveDocument(d)
    const doc = verifySaved(d, bytes)
    const items = documentPatterns(doc)
    const check = readPAT(writePAT(items))
    if (check.entries.length !== original.length + 1 || !check.entries.some((e) => e.pattern.id === id))
      throw Error('PAT re-export failed')
    row.name = createHash('sha256').update(path).digest('hex') + (d.psb ? '.psb' : '.psd')
    if (directory) writeFileSync(join(directory, row.name), bytes, { flag: 'wx' })
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
