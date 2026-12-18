// A live type stencil with synthetic straight color and coverage samples.
// For each RGB space only the 16-bit transfer card measures the curve.
// All random colors and all 8-bit cases are independent controls.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { textRamp } from './type-colors.js'
import { attachData } from '../core/precision.js'
import { saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export const typeProfiles = [
  'untagged', 'srgb', 'adobe-rgb', 'display-p3', 'prophoto-rgb',
  'linear-srgb', 'rec2020', 'rec709', 'dci-p3', 'wide-gamut',
]

export function typeCard(profile, depth, random, seed = 380710) {
  const d = textRamp({ kind: 'global', color: '#000000', depth, profile: profile === 'untagged' ? false : profile })
  const max = depth === 16 ? 65535 : 255
  const steps = depth === 16 ? 32768 : 255
  const word = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return (seed >>> 16) & max
  }
  for (const foreground of [false, true]) {
    const data = depth === 16 ? new Uint16Array(4 * 65536) : new Uint8ClampedArray(4 * 65536)
    for (let i = 0; i < 65536; i++) {
      if (random) {
        data.set([word(), word(), word(), foreground ? word() : max], 4 * i)
        continue
      }
      // R/G are complementary white-on-black and black-on-white ramps.
      // Blue mixes every input level twice, at two different opacities.
      const v = Math.round(((i % (steps + 1)) * max) / steps)
      if (foreground) data.set([max, 0, i <= steps ? 0 : max, i <= steps ? v : Math.round(max / 2)], 4 * i)
      else data.set([0, max, v, max], 4 * i)
    }
    attachData(d.layers.at(foreground ? -1 : 0).canvas, { width: 256, height: 256, data })
  }
  return d
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const profile of typeProfiles)
    for (const depth of [16, 8])
      for (const kind of ['transfer', 'random']) {
        const file = [profile, depth, kind].join('-') + '.psd'
        const d = typeCard(profile, depth, kind === 'random', 51904 + cases.length)
        const bytes = saveDocument(d)
        verifySaved(d, bytes)
        writeFileSync(join(dir, file), bytes)
        cases.push({ file, depth, profile, kind })
      }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
  console.log(cases.length, 'type light controls')
}
