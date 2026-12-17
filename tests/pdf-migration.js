// Produce small, synthetic press and artwork cases only. Re-run after each native pass.
import '../cli/engine.js'
import { mkdirSync, existsSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  saveDocument as save,
  applyOperation as edit,
} from '../core/document.js'
import { checkedPdf } from '../core/pdf-write.js'
import { verifySaved } from '../core/audit.js'
import { plateSamples } from '../core/channels.js'

const root = resolve(process.argv[2] || 'output/native-pdf')
const phase = existsSync(join(root, 'second')) ? 2 : existsSync(join(root, 'returned')) ? 1 : 0
const before = phase === 2 ? 'second' : 'returned',
  dest = phase === 1 ? 'edited' : 'input'
const names = ['Coast 2018', 'Shore 2026', 'Harbor 2027', 'Design 2028']
const specs = []
function make(row) {
  const { depth, mode, opaque, plates } = row
  const d = create(313, 191, opaque ? '#f8e7ce' : null, { mode, depth, resolution: 144 })
  const box = (x, y, w, h, color, opacity = 1) => {
    const id = edit(d, { op: 'rect', x, y, width: w, height: h, color })
    if (opacity !== 1) edit(d, { op: 'set', id, opacity })
  }
  box(16, 20, 280, 144, '#165c62')
  box(16, 132, 280, 32, '#125061')
  box(16, 132, 72, 32, '#ee7b45')
  box(32, 42, 41, 5, '#e3bc78')
  box(282, 32, 22, 84, '#fc824e', 0.49)
  edit(d, { op: 'text', text: names[0], x: 35, y: 104, size: 31, color: '#fff2dd' })
  const add = (name, kind, x, y, width, height, value, color = '#c62242') => {
    edit(d, { op: 'channel', action: 'add', name, kind, color, value: 255 })
    edit(d, {
      op: 'channel',
      action: 'fill',
      index: d.plates.length - 1,
      selection: { x, y, width, height },
      value,
    })
  }
  add('Window A', 'protected', 36, 77, 173, 47, 67)
  for (let i = 0; i < plates; i++) {
    if (i === 1) add('Window B', 'selected', 18, 153, 133, 21, 192)
    const label = i ? 'Ink ' + (12 - i) : '光油'
    add(
      label,
      'spot',
      23 + 23 * i,
      55 + (i % 3) * 2,
      18,
      9,
      17 + 20 * i,
      ['#845823', '#44b285', '#891e59'][i % 3],
    )
  }
  return d
}
function check(d, row, step) {
  assert.equal(d.pdf?.spots, row.plates)
  assert.equal(d.depth, row.depth)
  assert.equal(d.mode, row.mode)
  assert.equal(d.resolution, 144)
  assert.equal(d.width, 313)
  assert.equal(d.height, 191)
  assert.equal(d.layers.length, 7)
  assert(!d.layers.at(-1).textProtected)
  assert.equal(d.layers.at(-1).text?.text, names[step])
  assert.equal(d.plates.length, row.inks.length)
  for (const [i, plate] of d.plates.entries()) {
    const { name, kind, x, y, inside, outside } = row.inks[i]
    assert.deepEqual([plate.kind, plate.name], [kind, name])
    const samples = plateSamples(d, i)
    assert(
      Math.abs(samples[y * 313 + x] - inside) <= 1,
      row.file + ' ' + name + ' inside ' + samples[y * 313 + x] + ' vs ' + inside,
    )
    assert(
      Math.abs(samples[0] - outside) <= 1,
      row.file + ' ' + name + ' outside ' + samples[0] + ' vs ' + outside,
    )
  }
}
if (!phase) {
  for (const mode of ['RGB', 'CMYK', 'Grayscale', 'Lab'])
    for (const depth of [8, 16]) {
      specs.push({ mode, depth, opaque: false, plates: 3 })
      if (mode === 'RGB') for (const plates of [0, 11]) specs.push({ mode, depth, opaque: true, plates })
    }
} else specs.push(...JSON.parse(read(join(root, 'cases.json'), 'utf8')))
const out = (name, b) => write(join(root, dest, name), b, { flag: 'wx' })
if (phase !== 2) mkdirSync(join(root, dest), { recursive: true })
for (const row of specs) {
  const file = (row.file ??= row.mode.toLowerCase() + '-' + row.depth + '-' + row.plates)
  let d
  if (!phase) {
    d = make(row)
    row.inks = d.plates.map(({ name, kind }, i) => {
      const samples = plateSamples(d, i),
        pos = samples.findIndex((v) => v !== samples[0])
      return { name, kind, x: pos % 313, y: Math.floor(pos / 313), inside: samples[pos], outside: samples[0] }
    })
  } else {
    const bytes = read(join(root, before, file + '.pdf'))
    d = open(bytes)
    check(d, row, phase === 1 ? 1 : 3)
    assert.deepEqual(Buffer.from(checkedPdf(d).bytes), bytes)
    if (phase === 2) continue
    edit(d, { op: 'set', id: d.layers[1].id, name: 'New label' })
    const renamed = checkedPdf(d)
    assert(renamed.pages[0].pagePreserved, file + ' native page')
    check(renamed.reopened, row, 1)
    out(file + '-rename.pdf', renamed.bytes)
    edit(d, { op: 'editText', id: d.layers.at(-1).id, text: names[2] })
  }
  const psd = save(d)
  verifySaved(d, psd)
  out(file + '.psd', psd)
  const { bytes, reopened, pages } = checkedPdf(d, { spots: true })
  assert.equal(pages[0].spotPlates, row.plates)
  check(reopened, row, phase * 2)
  out(file + '.pdf', bytes)
}
if (!phase) write(join(root, 'cases.json'), JSON.stringify(specs, null, 2), { flag: 'wx' })
console.log('Checked', specs.length, 'layered PDFs in round', phase)
