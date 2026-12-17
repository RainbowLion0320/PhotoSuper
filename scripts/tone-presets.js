// Put results in an empty directory, never beside third party preset files.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import '../cli/engine.js'
import { applyOperation, createDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { readTonePreset, writeTonePreset, tonePreset, presetInputs } from '../core/tone-preset.js'
const destination = process.env.PHOTOSUPER_VERIFY_DIR
assert(destination && process.argv.length > 2, 'Set PHOTOSUPER_VERIFY_DIR and pass ACV files.')
for (const path of process.argv.slice(2)) {
  const data = readFileSync(path)
  const preset = readTonePreset(data, path)
  assert.equal(preset.type, 'acv')
  assert(data.equals(writeTonePreset(preset)), path)
  const d = createDocument(80, 50, '#647082')
  applyOperation(d, { op: 'adjustment', ...presetInputs(preset, d.mode) })
  const bytes = saveDocument(d)
  const loaded = verifySaved(d, bytes)
  const exported = writeTonePreset(tonePreset(loaded.layers[1].adjustment, d.mode))
  const file = join(destination, createHash('sha256').update(path).digest('hex') + '.acv')
  writeFileSync(file, exported, { flag: 'wx' })
  writeFileSync(file + '.psd', bytes, { flag: 'wx' })
  console.log(JSON.stringify({ path, file, records: preset.rows.size, identical: data.equals(exported) }))
}
