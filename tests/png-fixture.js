// check-png.py supplies a new temporary folder with independent PNGs.
import '../cli/engine.js'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pngCanvas } from '../core/png-input.js'
import { pngOutput } from '../core/png-output.js'
import { imageDocument, openDocument, saveDocument } from '../core/document.js'

const dir = process.argv[2]
for (const name of readdirSync(dir).filter((f) => f.endsWith('.png'))) {
  const path = join(dir, name.slice(0, -4))
  const d = imageDocument(pngCanvas(readFileSync(path + '.png')))
  const bytes = saveDocument(d)
  writeFileSync(path + '.psd', bytes, { flag: 'wx' })
  const back = pngOutput(openDocument(bytes), { depth: d.depth, colorSpace: 'untagged' })
  writeFileSync(path + '.back', back.bytes, { flag: 'wx' })
}
