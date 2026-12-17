import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { runCorpus } from './corpus.js'
import { openDocument, saveDocument } from '../core/document.js'
import { modeSource } from '../core/mode-edit.js'
import { checkedEps } from '../core/eps-write.js'

const directory = process.env.PHOTOSUPER_VERIFY_DIR
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const raw = readFileSync(file),
      d = openDocument(new Uint8Array(raw.buffer, raw.byteOffset, raw.length))
    const name = createHash('sha256').update(row.file).digest('hex')
    const dcs = ['Duotone', 'Multichannel', 'CMYK'].includes(d.mode)
    const options = {
      format: dcs ? 'dcs2' : 'eps',
      includeChannels: d.mode === 'Multichannel',
      preview: 'none',
      encoding: ['binary', 'hex', 'ascii85'][parseInt(name[0], 16) % 3],
      clip: false,
      convert: true,
    }
    const { bytes, report } = checkedEps(d, options)
    const q = openDocument(bytes)
    assert(Buffer.from(checkedEps(q, { original: true }).bytes).equals(bytes))
    assert.equal(q.width, d.width)
    assert.equal(q.height, d.height)
    const recovered = saveDocument(q)
    const rebuilt = !Buffer.from(modeSource(d, saveDocument)).equals(raw)
    if (directory) {
      writeFileSync(join(directory, name + '.eps'), bytes)
      writeFileSync(join(directory, name + '.psd'), recovered)
    }
    Object.assign(row, { name, source: d.mode, originalDepth: d.depth, rebuilt, ...report, ok: true })
  } catch (e) {
    row.error = e.message.slice(0, 200)
  }
  return row
})
