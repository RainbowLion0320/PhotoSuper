// Verify assignment separately from color conversion. Numeric plate
// values must be invariant under assignment or removal of an ICC tag.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { openDocument, snapshot, applyOperation, saveDocument, flatten } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { runCorpus } from './corpus.js'
import { profileOf } from '../core/color-profile.js'

const hash = (data) => createHash('sha256').update(data).digest('hex')
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('file too large')
    const bytes = readFileSync(file),
      d = openDocument(bytes),
      scan = scanPSD(bytes)
    const key = hash(file).slice(0, 24)
    const { mode, depth } = d
    row.mode = mode
    row.depth = depth
    row.source = d.profile?.name
    row.untagged = d.untagged
    if (!d.compatibility.editable) {
      row.skipped = 'read only'
      return row
    }
    const target = ['Grayscale', 'Duotone'].includes(mode)
      ? 'sgray'
      : mode === 'CMYK'
        ? 'cmyk-view'
        : ['RGB', 'Indexed'].includes(mode)
          ? 'display-p3'
          : null
    function run(name, op) {
      const doc = snapshot(d)
      applyOperation(doc, { op: 'colorProfile', ...op })
      const data = saveDocument(doc)
      if (name === 'assign') {
        const same = Buffer.from(data.subarray(scanPSD(data).layerMask)).equals(
          bytes.subarray(scan.layerMask),
        )
        if (!same) throw Error('assignment changed layer or composite bytes')
      }
      verifySaved(doc, data)
      row[name] = key + '-' + name + (doc.psb ? '.psb' : '.psd')
      if (process.env.PHOTOSUPER_VERIFY_DIR)
        writeFileSync(join(process.env.PHOTOSUPER_VERIFY_DIR, row[name]), data, { flag: 'wx' })
    }
    if (!target) {
      row.skipped = 'no assignable space'
      return row
    }
    row.digest = hash(profileOf(target).bytes)
    run('assign', { action: 'assign', profile: target })
    if (d.profile) run('discard', { action: 'discard' })
    if (['RGB', 'Grayscale'].includes(mode) && !d.profileIssue) {
      row.layers = flatten(d.layers).length
      run('convert', { action: 'convert', profile: target })
    }
    row.ok = true
  } catch (e) {
    row.error = e.message
    row.where = e.stack?.split('\n').slice(1, 3)
  }
  return row
}
runCorpus(measure)
