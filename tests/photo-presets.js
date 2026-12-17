// Generate only synthetic Photo Filter layers. --browser includes the two
// fixed-size synthetic saves from tests/browser.photo-filter.js.
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { applyOperation as edit, saveDocument as save, openDocument as open } from '../core/document.js'
import { readSettings } from '../core/adjustment-edit.js'
import { photoPresets } from '../core/photo-preset.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { toneRamp } from './tone-samples.js'

const [, , root = 'output/photo-presets', action] = process.argv
const kind = 'photo filter'
const settings = (d) => readSettings(d.layers[1].adjustment, d.mode, d)
const manifest = join(root, 'input', 'cases.json')
const readDoc = (folder, file) => open(read(join(root, folder, file)))
function encode(d) {
  const raw = save(d)
  const bytes = d.depth === 16 ? photoshopCopy16(raw).bytes : raw
  verifySaved(d, bytes)
  return bytes
}
function collect(file, bytes, rows) {
  const d = open(bytes)
  assert.equal(d.layers.length, 2)
  const { mode, depth } = d
  assert.equal(mode, 'RGB')
  const original = settings(d)
  const { l, a, b } = d.layers[1].adjustment.color
  const lab = [Math.round(l * 10000), ...[a, b].map((v) => Math.round(v * (v < 0 ? 12800 : 12700)))]
  write(join(root, 'input', file), bytes, { flag: 'wx' })
  const expected = { ...original, density: 0.64, preserveLuminosity: !original.preserveLuminosity }
  edit(d, { op: 'editAdjustment', id: d.layers[1].id, kind, settings: expected })
  assert.deepEqual(settings(d), expected)
  write(join(root, 'expected', file), encode(d), { flag: 'wx' })
  rows.push({ file, mode, depth, lab, original, expected })
}
if (action === '--check') {
  const rows = JSON.parse(read(manifest))
  for (const { file, original, expected } of rows) {
    const d = readDoc('returned', file)
    const before = readDoc('input', file)
    assert.deepEqual(settings(d), expected, file)
    assert.deepEqual(d.layers[1].adjustment.color, before.layers[1].adjustment.color, file)
    edit(d, { op: 'editAdjustment', id: d.layers[1].id, kind, settings: original })
    assert.deepEqual(settings(open(encode(d))), original, file)
  }
  console.log(rows.length + ' Adobe edits returned, restored and saved')
} else {
  mkdir(root)
  for (const dir of ['input', 'expected']) mkdir(join(root, dir))
  const rows = []
  for (const [i, preset] of Object.keys(photoPresets).entries()) {
    const d = toneRamp('RGB', i % 2 === 0 ? 8 : 16)
    edit(d, {
      op: 'adjustment',
      kind,
      settings: { preset, density: (i + 5) / 100, preserveLuminosity: i % 3 !== 0 },
    })
    assert.equal(settings(d).color, photoPresets[preset][1])
    collect('preset-' + i + '.psd', encode(d), rows)
  }
  if (action === '--browser')
    for (const tag of ['neutral', 'edit']) {
      const bytes = read('output/playwright/photo-' + tag + '.psd')
      const d = open(bytes)
      assert.deepEqual([d.width, d.height, d.depth], [600, 380, 16])
      assert.deepEqual(
        settings(d),
        tag === 'neutral'
          ? { color: '#1dadff', density: 0.47, preserveLuminosity: true }
          : { color: '#ebb113', density: 0.35, preserveLuminosity: false },
      )
      collect('preset-' + tag + '.psd', bytes, rows)
    }
  write(manifest, JSON.stringify(rows), { flag: 'wx' })
  console.log(rows.length + ' synthetic presets')
}
