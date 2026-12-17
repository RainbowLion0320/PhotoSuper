// Generate synthetic integer ramps and near-threshold mixtures.
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { applyOperation as edit, saveDocument as save } from '../core/document.js'
import { toneRamp } from './tone-samples.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'

const root = process.argv[2],
  path = join(root, 'input'),
  rows = []
mkdir(root)
mkdir(path)
for (const mode of ['RGB', 'CMYK', 'Lab', 'Grayscale'])
  for (const depth of [8, 16]) {
    for (const level of [2, 25, 62, 95, 127, 128, 135, 151, 187, 224, 254]) {
      const file = 'cuts-' + mode.toLowerCase() + depth + '-' + level + '.psd'
      const d = toneRamp(mode, depth, level)
      edit(d, { op: 'adjustment', kind: 'threshold', settings: { level } })
      let bytes = save(d)
      if (depth === 16) bytes = photoshopCopy16(bytes).bytes
      verifySaved(d, bytes)
      write(join(path, file), bytes, { flag: 'wx' })
      rows.push({ file, mode, depth, level })
    }
  }
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' threshold cases')
