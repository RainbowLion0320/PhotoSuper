// Build synthetic masked controls with the independent color planes generated
// by check-point-phase.py. No offset or full-color reference enters the PSD.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  applyOperation as edit,
  createDocument,
  openDocument,
  saveDocument,
  locate,
  surface,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { replaceResources } from '../core/resources.js'
import { registeredDots } from '../core/smart-filter.js'
import { verifySaved } from '../core/audit.js'

const root = process.argv[2]
if (!root) throw Error('Run tests/check-point-phase.py with a new output directory')
function samples(path, w, h) {
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d'),
    im = ctx.createImageData(w, h)
  im.data.set(readFileSync(path))
  ctx.putImageData(im, 0, 0)
  return canvas
}
function control(bytes) {
  const word = (v) => {
    const a = Buffer.alloc(4)
    a.writeUInt32BE(v)
    return a
  }
  const name = (s) => Buffer.concat([word(s.length), Buffer.from(s, 'utf16le').swap16()])
  const version = Buffer.concat([
    word(1),
    Buffer.of(1),
    name('PhotoSuper control'),
    name('Adobe Photoshop CS6'),
    word(1),
  ])
  return replaceResources(bytes, scanPSD(bytes), new Map([[1057, version]]))
}
for (const { name, w, h, cellSize, randomSeed, crop } of JSON.parse(
  readFileSync(join(root, 'input', 'cases.json')),
)) {
  const path = (s) => join(root, s.endsWith('.psd') ? 'input' : '.', name + '-' + s)
  const canvas = samples(path('src.rgba'), w, h)
  const base = createDocument(w, h, '#808080')
  base.layers[0].canvas = canvas
  const d = createDocument(w, h),
    data = saveDocument(base)
  const id = edit(d, { op: 'placeSmart', data, canvas, filename: 'source.psd', x: 0, y: 0 })
  edit(d, {
    op: 'smartFilter',
    id,
    kind: 'pointillize',
    params: { cellSize, randomSeed },
    background: '#226044',
    selection: { x: 0, y: 0, width: crop, height: h },
  })
  locate(d, id).l.canvas = samples(path('masked.rgba'), w, h)
  const source = control(saveDocument(d))
  writeFileSync(path('source.psd'), source, { flag: 'wx' })
  let doc = openDocument(source)
  function inspect() {
    const l = locate(doc, id).l
    const item = l.placedLayer.filter.list[0]
    assert.deepEqual(item.filter, { cellSize, randomSeed })
    const phase = registeredDots(doc, l, item)
    assert.ok(phase?.anchors >= 12, name)
    assert.equal(
      registeredDots(doc, l, { ...item, filter: { ...item.filter, randomSeed: randomSeed ^ 1 } }),
      undefined,
    )
    assert.equal(
      registeredDots(doc, l, { ...item, filter: { ...item.filter, cellSize: cellSize + 1 } }),
      undefined,
    )
    assert.equal(registeredDots({ ...doc, versionInfo: {} }, l, item), undefined)
    return phase
  }
  function save(label) {
    const bytes = saveDocument(doc)
    writeFileSync(path(label + '.psd'), bytes, { flag: 'wx' })
    doc = verifySaved(doc, bytes)
  }
  const phase = inspect()
  assert.deepEqual(Buffer.from(saveDocument(doc)), Buffer.from(source))
  edit(doc, { op: 'filterMask', id, action: 'remove' })
  save('revealed')
  inspect()
  edit(doc, { op: 'smartFilter', id, action: 'update', index: 0, background: '#e08243' })
  save('recolor')
  inspect()
  console.log(name, phase.anchors, phase.choices)
}
