// Native, editable Satin over a white raster. No external PSD or PAT data.
import '../cli/engine.js'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { verifySaved } from '../core/audit.js'

const ramps = {
  line: [[0, 0], [255, 255]],
  bend: [[0, 0], [32, 7], [64, 38], [96, 101], [128, 166], [159, 209], [191, 235], [223, 248], [255, 255]],
  cone: [[0, 0], [128, 255], [255, 0]],
  desc: [[0, 255], [255, 0]],
}
export function satinDocument({
  name = 'cone', angle = 0, size = 14, distance = 11, shape = 'rect', aa = false, depth = 8, invert = false,
} = {}) {
  const d = createDocument(144, 120, '#ffffff', { depth })
  const id = applyOperation(d, {
    op: shape, name: 'Satin', x: 26, y: 24, width: 96, height: 72, color: '#ffffff',
  })
  const curve = ramps[name].map(([x, y]) => ({ x, y, curved: name !== 'cone' }))
  applyOperation(d, {
    op: 'effect', id, kind: 'satin', color: '#000000', opacity: 1, angle, invert,
    distance, size, antialiased: aa, blendMode: 'normal', contour: { name, curve },
  })
  return d
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(dir, { recursive: true })
  const rows = []
  function add(name, depth, [angle, size, distance, shape, aa, invert = false]) {
    const file = 'satin-' + String(rows.length).padStart(3, '0') + '.psd'
    const spec = { file, name, depth, angle, size, distance, shape, aa, invert, points: ramps[name] }
    const d = satinDocument(spec)
    const bytes = saveDocument(d)
    const buffer = depth === 16 ? photoshopCopy16(bytes).bytes : bytes
    verifySaved(d, buffer)
    writeFileSync(join(dir, file), buffer, { flag: 'wx' })
    rows.push(spec)
  }
  for (const name of Object.keys(ramps)) {
    for (const variant of [
      [0, 14, 11, 'rect', false], [19, 14, 11, 'rect', false], [19, 14, 11, 'ellipse', false],
      [90, 5, 3, 'rect', false], [37, 2, 3, 'rect', true], [19, 14, 11, 'ellipse', true],
      [130, 9, 0, 'rect', false], [0, 0, 11, 'rect', false, true], [90, 1, 1, 'rect', false, true],
      [19, 2, 11, 'ellipse', false, true], [37, 3, 3, 'ellipse', true, true],
      [95, 7, 1, 'rect', true, true], [21, 31, 11, 'ellipse', true, true],
      [130, 51, 0, 'rect', false, true], [180, 26, 50, 'rect', true, true],
    ]) add(name, 8, variant)
    for (const depth of [16, 32])
      for (const variant of [
        [0, 14, 0, 'rect', false], [19, 14, 11, 'ellipse', true], [37, 2, 3, 'rect', true],
        [88, 0, 1, 'rect', false], [120, 20, 11, 'ellipse', false, true],
      ]) add(name, depth, variant)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
}
