// Synthetic source files for browser.color-settings.js. The host can also
// supply a locally installed CSF and independently check the extracted ICCs.
import '../cli/engine.js'
import { mkdirSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { createDocument, saveDocument as save, applyOperation } from '../core/document.js'
import { profileOf, iccFile } from '../core/color-profile.js'
import { colorSettings } from '../core/color-settings.js'
import { settingsFixture } from './csf-fixture.js'
import { localCMYK } from './local-cmyk.js'

const [, , folder = 'output/color-settings', source] = process.argv
const rgb = profileOf('display-p3').bytes
const ink = iccFile(read(localCMYK)).bytes
const gray = profileOf('sgray').bytes
const csf = source ? read(source) : settingsFixture({ wRGB: rgb, wCMY: ink, wGry: gray, wSpt: gray })
const profiles = colorSettings(csf)
mkdirSync(folder)
const put = (file, data) => write(join(folder, file), data, { flag: 'wx' })
put('working.csf', csf)
put('broken.csf', csf.subarray(0, 200))
put('rgb-only.csf', settingsFixture({ wRGB: rgb }))
const sheet = createDocument(200, 128, '#805342', { mode: 'CMYK' })
for (const [i, color] of ['#00ab6d', '#3e50bc', '#ff9317', '#fbfbf2', '#eb2d52', '#242932'].entries()) {
  applyOperation(sheet, {
    op: 'rect',
    x: 8 + (i % 3) * 64,
    y: 8 + Math.floor(i / 3) * 60,
    width: 56,
    height: 52,
    color,
  })
}
put('original.psd', save(sheet))
put('other.psb', save(sheet, { psb: true }))
applyOperation(sheet, { op: 'colorProfile', action: 'discard' })
put('unmanaged.psd', save(sheet))
put('clear.psd', save(sheet))
applyOperation(sheet, { op: 'colorProfile', action: 'assign', profileData: ink })
put('tagged.psd', save(sheet))
console.log(Object.fromEntries(Object.entries(profiles).map(([k, p]) => [k, p.name])))
