// Choose the same local CMYK space as the Photoshop host. The input
// folder contains synthetic untagged test documents only.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { applyOperation as edit, saveDocument as save, openDocument as open } from '../core/document.js'
import { toneRamp } from './tone-samples.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { verifySaved } from '../core/audit.js'
import { localCMYK } from './local-cmyk.js'
import { sunset } from './map-fixture.js'
import { colorSettings, isColorSettings, settingsProfile } from '../core/color-settings.js'

const [, , root = 'output/working-ink', filename = localCMYK] = process.argv
const isSettings = isColorSettings(filename)
const profileData = isSettings ? settingsProfile(colorSettings(read(filename)), 'CMYK').bytes : read(filename)
const mode = 'CMYK'
const rows = []
mkdir(root)
mkdir(join(root, 'input'))
mkdir(join(root, 'reference'))
const target = (d, action) => edit(d, { op: 'colorProfile', action, profileData })
const record = (file, bytes) => write(join(root, file), bytes, { flag: 'wx' })
for (const depth of [8, 16]) {
  for (const untagged of [false, true]) {
    const doc = toneRamp(mode, depth)
    const state = untagged ? 'untagged' : 'missing'
    if (untagged) edit(doc, { op: 'colorProfile', action: 'discard' })
    const src = save(doc)
    record(state + depth + '.psd', src)
    for (const photo of isSettings ? [false, true] : [false]) {
      const kind = photo ? 'photo filter' : 'gradient map'
      const current = open(src)
      target(current, 'working')
      assert.deepEqual(save(current), src)
      const ref = open(src)
      target(ref, 'assign')
      if (!photo) record('reference/' + state + depth + '.psd', save(ref))
      for (const [i, method] of ['classic', 'linear', 'perceptual', 'smooth'].entries()) {
        const psb = (photo || depth === 16) && i % 2 === 1
        const density = [0.47, 0.62, 0.27, 0.84][i]
        const preserveLuminosity = i === 0 || i === 3
        const color = ['#ec8a00', '#0071dd', '#ffc500', '#912bd4'][i]
        const file =
          (psb ? 'edge-' : '') +
          (photo ? 'filter-' : 'press-') +
          state +
          '-' +
          depth +
          '-' +
          i +
          (psb ? '.psb' : '.psd')
        for (const d of [current, ref]) {
          const id = d.layers[1]?.id
          edit(d, {
            op: id == null ? 'adjustment' : 'editAdjustment',
            id,
            kind,
            ...(photo
              ? { settings: { color, density, preserveLuminosity } }
              : { gradient: { ...sunset, method, dither: false } }),
          })
          let bytes = save(d, { psb })
          if (depth === 16) bytes = photoshopCopy16(bytes).bytes
          const reopened = verifySaved(d, bytes)
          assert.equal(!!reopened.profile, d === ref)
          assert.equal(!!reopened.workingProfile, d !== ref)
          record((d === ref ? 'reference/' : 'input/') + file, bytes)
        }
        rows.push({ file, mode, depth, state, i, ...(photo ? { density, preserveLuminosity } : { method }) })
      }
    }
  }
}
record('input/cases.json', JSON.stringify(rows))
console.log(rows.length + ' temporary CMYK cases')
