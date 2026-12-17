import { shapeTile } from '../core/shape-paint.js'
import { openDocument as open } from '../core/document.js'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'

// Force a new render from the editable curves without reusing saved pixels.
export function rebuild(folder) {
  const root = join(folder, 'input')
  const to = join(folder, 'rebuilt')
  mkdir(to)
  for (const name of JSON.parse(read(join(root, 'cases.json')))) {
    const d = open(read(join(folder, 'returned', name + '.psd')))
    const box = { x: 0, y: 0, w: d.width, h: d.height }
    for (const [i, layer] of d.layers.slice(1).entries()) {
      const rgba = shapeTile(d, layer, box)
      const raw = new Uint8Array(2 * d.width * d.height)
      for (let j = 0; j < raw.length; j += 2) {
        raw[j] = Math.round(rgba[2 * j + 3] * 255)
        raw[j + 1] = Math.round(rgba[2 * j] * rgba[2 * j + 3] * 255)
      }
      write(join(to, name + '-' + i + '.bin'), raw)
    }
  }
}
