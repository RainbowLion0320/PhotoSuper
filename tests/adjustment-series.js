import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { applyOperation as edit, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { toneRamp } from './tone-samples.js'
import { rampDocument } from './adjustment-ramp.js'

// Write portable and large-document variants of the same live adjustment.
export function adjustmentSeries(root, prefix, kind) {
  const path = join(root, 'input'),
    rows = []
  mkdir(root)
  mkdir(path)
  function series(mode, depth, params, profile = 'none', large = (i) => i === 1) {
    const d = depth === 32 ? rampDocument(mode, depth) : toneRamp(mode, depth)
    if (profile !== 'none') edit(d, { op: 'colorProfile', action: 'assign', profile })
    let id
    for (const [i, settings] of params.entries()) {
      if (!settings) continue
      const psb = large(i)
      const file =
        (psb ? 'edge-' : '') +
        [prefix, profile, mode.toLowerCase() + depth, i].join('-') +
        (psb ? '.psb' : '.psd')
      if (id == null) id = edit(d, { op: 'adjustment', kind, settings })
      else edit(d, { op: 'editAdjustment', id, kind, settings })
      let bytes = save(d, { psb })
      if (depth === 16) bytes = photoshopCopy16(bytes).bytes
      verifySaved(d, bytes)
      write(join(path, file), bytes, { flag: 'wx' })
      rows.push({ file, mode, depth, profile, settings })
    }
  }
  function finish() {
    write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
    console.log(rows.length + ' ' + kind + ' cases')
  }
  return { series, finish }
}
