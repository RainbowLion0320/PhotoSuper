// An off-centre, perspective-warped object extends beyond its input rectangle after blur.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument, applyOperation as edit, saveDocument, renderDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { checkedPdf } from '../core/pdf-write.js'
import { checkedTiff } from '../core/tiff-write.js'
import { createHash } from 'node:crypto'

const root = process.argv[2]
mkdirSync(root)
const input = join(root, 'input'),
  expected = join(root, 'expected')
mkdirSync(input)
mkdirSync(expected)
const inner = createDocument(106, 99, '#ffdb5f', { psb: true })
edit(inner, { op: 'ellipse', x: 11, y: 7, width: 58, height: 58, color: '#ee3019' })
const data = saveDocument(inner),
  canvas = renderDocument(inner)
const log = []
for (const depth of [8, 16, 32]) {
  for (const stage of ['new', 'expanded', 'masked']) {
    const fresh = createDocument(312, 192, '#121c24', { depth })
    const id = edit(fresh, {
      op: 'placeSmart',
      name: 'Badge',
      data,
      canvas,
      filename: 'content.psb',
      x: 25,
      y: 40,
    })
    edit(fresh, { op: 'smartTransform', id, quad: [153, 38, 273, 25, 288, 153, 151, 141] })
    edit(fresh, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 1.6 } })
    const d = stage === 'new' ? fresh : verifySaved(fresh, saveDocument(fresh))
    if (stage !== 'new')
      edit(d, { op: 'smartFilter', id, action: 'update', index: 0, params: { radius: 5.2 } })
    if (stage === 'masked')
      edit(d, {
        op: 'filterMask',
        id,
        action: 'selection',
        selection: { x: 0, y: 0, width: 240, height: 192 },
      })
    const file = 'edge-' + depth + '-' + stage
    const formats = ['psd', 'psb', 'tif']
    if (depth !== 32) formats.push('pdf')
    for (const kind of formats) {
      const name = file + '-' + kind
      const bytes =
        kind === 'tif' ? checkedTiff(d).bytes : kind === 'pdf' ? checkedPdf(d).bytes : saveDocument(d, { psb: kind === 'psb' })
      writeFileSync(join(input, name + '.' + kind), bytes)
      const doc = verifySaved(d, bytes)
      writeFileSync(join(expected, name + '.psd'), saveDocument(doc))
      log.push({ name, depth, kind, stage, sha256: createHash('sha256').update(data).digest('hex') })
    }
  }
}
writeFileSync(join(input, 'cases.json'), JSON.stringify(log, null, 2) + '\n')
console.log(log.length, 'smart filter edge cases')
