// Complete integer and signed HDR ramps with native 'blnc' adjustments.
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { applyOperation as edit, openDocument as open, saveDocument as save } from '../core/document.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { verifySaved } from '../core/audit.js'
import { readSettings } from '../core/adjustment-edit.js'
import { toneRamp } from './tone-samples.js'
import { rampDocument } from './adjustment-ramp.js'

const [, , root = 'output/color-balance', action] = process.argv
const kind = 'color balance'
const repeat = action === '--edit'
const folder = repeat ? join(root, 'edited') : root,
  path = join(folder, 'input')
mkdir(folder)
mkdir(path)
const rows = []
const bands = ['shadows', 'midtones', 'highlights'],
  axes = ['cyanRed', 'magentaGreen', 'yellowBlue']
const controls = bands.flatMap((band) => axes.map((key) => band + '.' + key))
const palette = [
  [true],
  [true, 0, 0, 0, 100],
  [true, 0, 0, 0, -27, 0, 0, 0, 0, 8],
  [true, 51, -42, 5, 27, -15, -12, -9, 68, -27],
  [true, 100, -100, -79, -100, 100, 93, -100, -68, 100],
  [false, 0, 0, 0, 100, -100, 0],
  [false, 0, 100, -100, 0, -100, 100, 0, 100, -100],
  [false, -25, 68, -35, 27, -15, -12, -9, 68, -27],
  [false, 100, 100, 100, 100, 100, 100, 100, 100, 100],
  [true, 0, 0, 0, 0, 50, -50],
  [true, 0, 100, -100],
  [false, 0, 0, 0, 0, 0, 0, 0, 100, -100],
  [false, -100, 0, 99, -12, -8, 0, 100, -76, -49],
  [true, -19, 63, -17, 51, -13, -58, 24, -38, 16],
  [false, -45, 37, -35, 30, 21, -87, 7, 23, -46],
  [true, 100, -48, -11, 82, -25, 67, -19, -37, 96],
]
const settings = (d) => readSettings(d.layers[1].adjustment, d.mode, d)
function emit(d, i, expected) {
  const { mode, depth } = d,
    psb = i % 4 === 0
  const file =
    (psb ? 'edge-' : '') + 'balance-' + mode.toLowerCase() + depth + '-' + i + (psb ? '.psb' : '.psd')
  let data = save(d, { psb })
  if (depth === 16) data = photoshopCopy16(data).bytes
  verifySaved(d, data)
  assert.deepEqual(settings(open(data)), expected, file)
  write(join(path, file), data, { flag: 'wx' })
  rows.push({ file, mode, depth, i, repeat, settings: expected })
}
if (repeat) {
  for (const row of JSON.parse(read(join(root, 'input/cases.json')))) {
    const d = open(read(join(root, 'returned', row.file.replace(/\.psb$/, '.psd'))))
    assert.deepEqual(settings(d), row.settings, row.file)
    const patch = { preserveLuminosity: !row.settings.preserveLuminosity }
    for (let i = 0; i < 3; i++) {
      const key = bands[i] + '.' + axes[(row.i + i) % 3]
      patch[key] = row.settings[key] > 0 ? -(row.i + 13 + i) : 27 + i + row.i
    }
    edit(d, { op: 'editAdjustment', kind, id: d.layers[1].id, settings: patch })
    emit(d, row.i, { ...row.settings, ...patch })
  }
} else {
  for (const mode of ['RGB', 'Lab', 'CMYK'])
    for (const depth of mode === 'RGB' ? [8, 16, 32] : [8, 16]) {
      const source = save(depth === 32 ? rampDocument(mode, depth) : toneRamp(mode, depth))
      for (const [i, [preserveLuminosity, ...values]] of palette.entries()) {
        const d = open(source)
        const s = { preserveLuminosity, ...Object.fromEntries(controls.map((k, j) => [k, values[j] ?? 0])) }
        edit(d, { op: 'adjustment', kind, settings: s })
        emit(d, i, s)
      }
    }
}
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' color balance files')
