// Run once to generate new and converted color lookups. Run again after
// photoshop-reopen.jsx to edit the host's copy and test a second handoff.
import '../cli/engine.js'
import { existsSync, readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { openDocument as open, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { rampDocument } from './adjustment-ramp.js'
import { presetLookup } from '../core/lut-presets.js'

const root = process.argv[2],
  second = existsSync(join(root, 'returned'))
const dir = second ? join(root, 'edited') : root
mkdir(dir)
const path = join(dir, 'input')
mkdir(path)
const rows = []
for (const mode of ['CMYK', 'Lab'])
  for (const depth of [8, 16]) {
    for (const [n, preset] of ['ice', 'archive', 'mantle', 'porcelain', 'spruce', 'ink'].entries()) {
      for (const convert of [false, true]) {
        const file = 'lut-' + mode.toLowerCase() + depth + '-' + (convert ? 'fromrgb-' : '') + n + '.psd'
        let d
        if (second) {
          d = open(read(join(root, 'returned', file)))
          const old = d.layers[1].adjustment
          assert.equal(old.lookupType, '3dlut')
          edit(d, {
            op: 'editAdjustment',
            kind: 'color lookup',
            id: d.layers[1].id,
            settings: { dataOrder: 'bgr', tableOrder: n % 2 ? 'rgb' : 'bgr', dither: false },
          })
        } else {
          d = rampDocument(convert ? 'RGB' : mode, depth, 257, 56)
          edit(d, { op: 'adjustment', kind: 'color lookup', settings: { preset, dither: false } })
          if (convert) edit(d, { op: 'convertMode', mode })
        }
        let b = save(d)
        if (depth === 16) b = photoshopCopy16(b).bytes
        const a = verifySaved(d, b).layers[1].adjustment
        assert.deepEqual(Buffer.from(a.lut3DFileData), Buffer.from(presetLookup(preset).bytes))
        assert.equal(
          Buffer.from(a.profile).subarray(12, 20).toString(),
          mode === 'CMYK' ? 'linkCMYK' : 'abstLab ',
        )
        write(join(path, file), b, { flag: 'wx' })
        rows.push({ mode, depth, preset, n, file, second, convert })
      }
    }
  }
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' lookups')
