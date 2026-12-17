// Pipe summaries to verify-exr.py for an independent highest-level check.
// Never store a copy of a third-party fixture in the project.
import '../cli/engine.js'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { exrIndex } from '../core/exr-index.js'
import { readExrPlanes } from '../core/exr-planes.js'
import { blockCodec } from '../core/exr-codec.js'
import { openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { saveLight } from '../core/light-save.js'

const sha = (b) => createHash('sha256').update(b).digest('hex')
function verify(path) {
  const bytes = new Uint8Array(readFileSync(path))
  const index = exrIndex(bytes)
  const codec = blockCodec(),
    channels = []
  let levels = 0
  for (const p of index.parts)
    for (const level of p.levels) {
      const planes = readExrPlanes(index, p, level, codec)
      levels++
      if (level.lx || level.ly) continue
      for (const c of planes)
        channels.push({
          part: p.index,
          name: c.name,
          sha: sha(c.bytesView),
          samples: c.samples.length,
          type: c.type,
        })
    }
  const doc = openDocument(bytes, { light: { embed: true } })
  const copy = verifySaved(doc, saveDocument(doc))
  const result = {
    path,
    levels,
    channels,
    original: sha(saveLight(copy, { mode: 'original' })) === sha(bytes),
  }
  try {
    result.unchanged = sha(saveLight(copy, { mode: 'update' })) === sha(bytes)
  } catch (error) {
    result.skipped = error.message
  }
  return result
}
for (const entry of process.argv.slice(2)) {
  for (const path of statSync(entry).isDirectory()
    ? readdirSync(entry)
        .filter((n) => /^[^.].+\.exr$/i.test(n))
        .sort()
        .map((n) => join(entry, n))
    : [entry]) {
    try {
      console.log(JSON.stringify(verify(path)))
    } catch (e) {
      console.log(JSON.stringify({ path, error: e.message }))
      process.exitCode = 1
    }
  }
}
