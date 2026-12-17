// Generate only synthetic PSD/PSB files for photoshop-reopen.jsx.
// Every supported mode/depth combination includes all 16 adjustment kinds.
import '../cli/engine.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  inspectDocument,
} from '../core/document.js'
import { adjustmentKinds, chartFor } from '../core/adjustment-edit.js'
import { verifySaved } from '../core/audit.js'
import { modeCopy } from '../app/save-copy.js'
import { rampDocument } from './adjustment-ramp.js'

const folder = join(process.argv[2], 'input')
mkdir(process.argv[2])
mkdir(folder)
const rows = []
const store = (file, bytes) => write(join(folder, file), bytes, { flag: 'wx' })

function command(kind, mode) {
  const chart = Object.keys(chartFor(mode))[0]
  const params = {
    'brightness/contrast': { brightness: -12, contrast: 21 },
    levels: { [chart + '.midtoneInput']: 1.18, [chart + '.shadowInput']: 14 },
    exposure: { exposure: 0.63, gamma: 1.05 },
    vibrance: { vibrance: 65, saturation: 21 },
    'hue/saturation': { 'master.hue': -26, 'master.saturation': 15 },
    'color balance': { 'midtones.cyanRed': -27, 'highlights.yellowBlue': 8 },
    'black & white': { useTint: true, tintColor: '#c68753' },
    'photo filter': { color: '#ec8a00', density: 0.47 },
    'channel mixer':
      mode === 'CMYK' ? { 'cyan.magenta': 32, 'black.cyan': 11 } : { 'red.green': 32, 'blue.red': 11 },
    'color lookup': { preset: 'ice', dither: false },
    posterize: { levels: 6 },
    threshold: { level: 135 },
    'gradient map': { from: '#22354a', to: '#e79952', dither: false },
    'selective color': { 'neutrals.c': -32, 'blacks.m': 12 },
  }
  return {
    op: 'adjustment',
    kind,
    name: 'Sample ' + kind,
    ...(kind === 'curves'
      ? {
          points: [
            [0, 0],
            [89, 127],
            [255, 255],
          ],
        }
      : { settings: params[kind] ?? {} }),
  }
}
for (const mode of ['RGB', 'Grayscale', 'CMYK', 'Lab'])
  for (const depth of [8, 16, 32]) {
    if (depth === 32 && ['CMYK', 'Lab'].includes(mode)) continue
    const suffix = mode.toLowerCase() + depth
    const base = create(96, 60, '#893f28', { mode, depth })
    for (const [i, color] of [
      '#4093af',
      '#2985f1',
      '#218949',
      '#1f122a',
      '#aaaaaa',
      '#e8c599',
      '#e422ab',
      '#f8f9fa',
      '#67b790',
      '#231100',
      '#555555',
    ].entries()) {
      edit(base, { op: 'rect', x: 8 * i + 8, y: 0, width: 8, height: 60, color })
    }
    edit(base, { op: 'convertMode', mode, depth, flatten: true })
    const input = save(base)
    for (const [i, kind] of adjustmentKinds.entries()) {
      const d = open(input)
      edit(d, command(kind, mode))
      const file = 'matrix-' + suffix + '-' + i + '.psd'
      const b = save(d)
      const re = verifySaved(d, b)
      assert.equal(re.layers[1].adjustment.type, kind)
      const risk = inspectDocument(re).compatibility.photoshop?.[0]?.code
      store(file, b)
      let appearance
      if (risk) {
        assert.equal(risk, 'emptyAdjustment')
        const psb = i % 2 === 0
        appearance = (psb ? 'edge-' : '') + 'appearance-' + suffix + '-' + i + (psb ? '.psb' : '.psd')
        const out = modeCopy(re, { op: 'saveVersion', appearance: true, psb })
        assert.equal(out.appearance.sourceLayers, 2)
        assert.deepEqual(save(re), b)
        store(appearance, out.bytes)
      }
      rows.push({ mode, depth, kind, file, risk, appearance })
    }
  }
assert.equal(rows.length, 160)
assert.equal(rows.filter((r) => r.risk).length, 49)
for (const depth of [8, 16, 32]) {
  const d = rampDocument('RGB', depth, 113, 37)
  edit(d, { op: 'set', id: 1, opacity: 0.64 })
  edit(d, { op: 'mask', id: 1, x: 6, y: 4, width: 103, height: 26 })
  edit(d, {
    op: 'channel',
    action: 'add',
    name: 'Selection',
    selection: { x: 3, y: 5, width: 44, height: 30 },
  })
  if (depth !== 32)
    edit(d, { op: 'channel', action: 'add', name: 'Spot blue', kind: 'spot', color: '#414cb7', value: 88 })
  edit(d, { op: 'adjustment', kind: 'exposure', settings: { exposure: 0.18 } })
  const file = 'alpha-' + depth + '.psd',
    appearance = 'edge-appearance-alpha-' + depth + '.psb'
  store(file, save(d))
  store(appearance, modeCopy(d, { op: 'saveVersion', psb: true, appearance: true }).bytes)
  rows.push({ file, appearance, mode: 'RGB', depth, alpha: true })
}
store('cases.json', JSON.stringify(rows))
console.log(rows.length + ' originals, ' + rows.filter((r) => r.appearance).length + ' appearance copies')
