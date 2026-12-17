// Standalone editable fills, before and after Photoshop's mask optimizations.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  renderDocument,
} from '../core/document.js'
import { renderPrecise } from '../core/compositor.js'

import { verifySaved } from '../core/audit.js'
import { makePattern, writePAT } from '../core/pattern-library.js'

const gopts = (align) => ({
  op: 'gradientLayer',
  color: '#ec422e',
  end: '#017ddd',
  line: [31, 39, 92, 65],
  gradient: { align },
})
const bbox = { x: 23, y: 35, width: 87, height: 56 }
const ops = {
  normal: [],
  disable: [{ op: 'maskOptions', disabled: true }],
  reduced: [{ op: 'maskOptions', density: 0.45 }],
  wide: [{ op: 'maskOptions', feather: 4.5 }],
  negative: [{ op: 'invertMask' }],
  move: [{ op: 'transform', target: 'mask', x: 54, y: 22, width: bbox.width, height: bbox.height }],
  clear: [{ op: 'removeMask' }],
}
function masked(kind, depth) {
  let d = create(145, 112, '#2d344f', { depth })
  if (kind === 'pattern') {
    const pixels = Uint8Array.from({ length: 13 * 9 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 1633) % 251))
    edit(d, { op: 'pattern', action: 'import', bytes: writePAT([makePattern(13, 9, pixels, 'Plaid')]) })
  }
  edit(d, { op: 'select', kind: 'rectangle', ...bbox })
  let id = edit(d, {
    ...{
      color: { op: 'shape', kind: 'fill', maskSelection: true, color: '#e17340' },
      pattern: { op: 'patternLayer', patternId: '@last', scale: 1.75, angle: 29, x: 2, y: 6 },
      grad: gopts(true),
      fixed: gopts(false),
    }[kind],
    name: 'Paint',
  })
  edit(d, { op: 'select', kind: 'none' })
  d = verifySaved(d, save(d))

  return { d, id }
}
function writeMasked(tag, depths = [8, 16, 32], kinds = ['color', 'pattern', 'grad', 'fixed']) {
  let cases = [],
    f = tag + '/input/'
  mkdir(tag)
  mkdir(f)
  for (let depth of depths)
    for (let kind of kinds) {
      let { d: src, id } = masked(kind, depth)
      let orig = save(src)
      for (let [step, changes] of Object.entries(ops)) {
        let d = open(orig)
        for (let o of changes) edit(d, { ...o, id })
        let a = save(d)
        const file = kind + depth + '-' + step + '.psd'
        verifySaved(d, a)
        write(f + file, a)
        cases.push({ file, kind, depth, step })
      }
    }
  write(f + 'cases.json', JSON.stringify(cases))
  console.log(cases.length)
}
function returned(root) {
  const cases = JSON.parse(read(root + '/input/cases.json'))
  mkdir(root + '/rebuilt')
  for (const { file, depth } of cases) {
    const d = open(read(root + '/returned/' + file))
    const live = { ...d, recompose: true }
    const samples =
      depth === 8
        ? renderDocument(live).getContext('2d').getImageData(0, 0, d.width, d.height).data
        : renderPrecise(live).data
    if (!samples || samples.BYTES_PER_ELEMENT !== depth / 8) throw Error('Incorrect sample depth ' + file)
    write(
      root + '/rebuilt/' + file + '.rgba',
      new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
    )
  }
}
const root = process.argv[2]
if (process.argv.includes('--returned')) returned(root)
else writeMasked(root)
