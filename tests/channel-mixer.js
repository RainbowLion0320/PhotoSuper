// Synthetic primary ramps, mixed samples, signed constants and HDR pixels.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { openDocument as open, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { rampDocument } from './adjustment-ramp.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { verifySaved } from '../core/audit.js'
const channels = (mode) =>
  mode === 'CMYK' ? ['cyan', 'magenta', 'yellow', 'black'] : ['red', 'green', 'blue']

const mixrows = [
  [
    [100, 0, 0, 15, 0],
    [0, 100, 0, 0, 0],
    [0, 0, 100, 0, 0],
    [0, 0, 0, 90, 0],
  ],
  [
    [88, 8, 7, -3, 0],
    [8, 17, 43, 32, 0],
    [0, 0, 30, 0, 0],
    [70, 0, 0, 0, 0],
  ],
  [
    [1, 0, 0, 0, 0],
    [0, 2, 0, 0, 0],
    [0, 0, 3, 0, 0],
    [0, 0, 0, 4, 0],
  ],
  [
    [5, 0, 0, 0, 0],
    [0, 6, 0, 0, 0],
    [0, 0, 7, 0, 0],
    [0, 0, 0, 8, 0],
  ],
  [
    [9, 0, 0, 0, 0],
    [0, 10, 0, 0, 0],
    [0, 0, 11, 0, 0],
    [0, 0, 0, 12, 0],
  ],
  [
    [13, 0, 0, 0, 0],
    [0, 14, 0, 0, 0],
    [0, 0, 15, 0, 0],
    [0, 0, 0, 16, 0],
  ],
  [
    [33, 0, 0, 0, 0],
    [0, 50, 0, 0, 0],
    [0, 0, 75, 0, 0],
    [0, 0, 0, 99, 0],
  ],
  [
    [-20, 0, 0, 0, 50],
    [0, -50, 0, 0, 70],
    [0, 0, -100, 0, 100],
    [0, 0, 0, -101, 105],
  ],
  [
    [125, 0, 0, 0, 0],
    [0, 55, 0, 0, 12],
    [0, 0, 85, 0, 10],
    [0, 0, 0, 109, -4],
  ],
  [
    [85, 22, -57, 4, 9],
    [21, 77, -15, 17, 13],
    [-24, -14, 151, -1, 2],
    [8, -15, 13, 143, -17],
  ],
  [[30, 59, 11, 100, 0]],
  [[20, 15, 10, 12, -12]],
]
function setMix(d, rows, id) {
  const cs = channels(d.mode),
    settings = { monochrome: rows.length === 1 }
  for (const [i, r] of (settings.monochrome ? ['gray'] : cs).entries()) {
    for (const [col, n] of [...cs, 'constant'].entries())
      settings[r + '.' + n] = rows[i][n === 'constant' ? 4 : col]
  }
  return edit(d, {
    op: id ? 'editAdjustment' : 'adjustment',
    ...(id ? { id } : {}),
    kind: 'channel mixer',
    settings,
  })
}

const root = process.argv[2]
if (!root) throw Error('Specify a test directory')
function store(d, file) {
  const raw = save({ ...d, recompose: true })
  verifySaved(d, raw)
  write(file, d.depth === 16 ? photoshopCopy16(raw).bytes : raw)
}
function build() {
  mkdir(root)
  mkdir(root + '/input')
  const cases = []
  for (const mode of ['RGB', 'CMYK'])
    for (const depth of mode === 'RGB' ? [8, 16, 32] : [8, 16])
      for (const [i, settings] of mixrows.entries()) {
        const d = rampDocument(mode, depth)
        setMix(d, settings)
        const file = mode.toLowerCase() + '-' + depth + '-' + i + '.psd'
        store(d, root + '/input/' + file)
        cases.push({ file, mode, depth, settings, next: mixrows[(i + 3) % mixrows.length] })
      }
  write(root + '/input/cases.json', JSON.stringify(cases))
  console.log(cases.length)
}
function returned() {
  const cases = JSON.parse(read(root + '/input/cases.json'))
  mkdir(root + '/rebuilt')
  mkdir(root + '/changes')
  mkdir(root + '/changes/input')
  for (const { file, next } of cases) {
    const d = open(read(root + '/returned/' + file))
    const l = d.layers[1]
    if (!l || l.adjustment?.type !== 'channel mixer') throw Error('Missing mixer ' + file)
    // Exercise the public edit path while retaining the original source plate.
    const row = l.adjustment.monochrome ? 'gray' : channels(d.mode)[0]
    const key = row + '.constant'
    const previous = l.adjustment[row].constant
    for (const v of [previous + 1, previous])
      edit(d, { op: 'editAdjustment', id: l.id, settings: { [key]: v } })
    store(d, root + '/rebuilt/' + file)
    setMix(d, next, l.id)
    store(d, root + '/changes/input/' + file)
  }
  write(root + '/changes/input/cases.json', JSON.stringify(cases))
}
if (process.argv.includes('--returned')) returned()
else build()
