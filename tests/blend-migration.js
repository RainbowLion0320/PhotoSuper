// Generate only synthetic color ramps. Run tests/photoshop-reopen.jsx and check-blend-migration.py next.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clippedGroup, grouped, opacityLayer, ties } from './blend-samples.js'
import { saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
const root = process.argv[2]
if (!root) throw Error('Pass a new test directory.')
const input = join(root, 'input'),
  cases = []
mkdirSync(root)
mkdirSync(input)
function add(name, d, params) {
  const file = name.replaceAll(' ', '-') + '.psd'
  const bytes = saveDocument(d)
  verifySaved(d, bytes)
  writeFileSync(join(input, file), bytes)
  cases.push({ file, ...params })
}
for (const mode of [
  'screen',
  'multiply',
  'normal',
  'difference',
  'overlay',
  'exclusion',
  'linear light',
  'linear burn',
  'hard mix',
]) {
  for (const first of ['normal', 'multiply']) add(first + '-' + mode, grouped(first, mode), { group: 254 })
}
for (const group of [22, 64, 117, 128, 220])
  add('amount-' + group, grouped('normal', 'screen', group), { group })
for (const mode of ['difference', 'color burn', 'color dodge'])
  for (const existing of [false, true]) {
    add((existing ? 'existing-' : 'new-') + mode, opacityLayer(mode, existing), { opacity: 88 })
  }
for (const mode of ['darker color', 'lighter color']) add(mode, ties(mode), {})
for (const [i, recipe] of [
  {},
  { first: 'multiply' },
  { first: 'multiply', second: 'normal' },
  { first: 'screen', second: 'multiply' },
  { hidden: true },
  { clipOpacity: 0 },
  { mask: true, blendMode: 'screen' },
  { fill: 143 },
  { opacity: 135 },
  { mask: true, opacity: 135 },
  { first: 'multiply', mask: true, opacity: 135 },
  { mask: true, adjustment: true },
].entries())
  add('clipped-' + i, clippedGroup(recipe), { clip: recipe })
writeFileSync(join(input, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
console.log(cases.length, 'layered blend tests written')
