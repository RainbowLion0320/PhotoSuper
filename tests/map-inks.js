// Distinct black separations that look alike. The first pin is moved
// past a neighbour, then edited in a second application session.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mapInkCopy, mapInkPlan } from '../core/map-handoff.js'
import { protectedCopy } from '../core/protected-copy.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { mapRamp } from '../core/gradient-map.js'
import { workingStop } from '../core/gradient-preview.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'

const [, , root, ...args] = process.argv
const align = args.includes('--align')
const second = args.includes('--edit') || align
const folder = join(root, align ? 'aligned' : second ? 'edited' : '', 'input')
mkdir(folder, { recursive: true })
const kind = 'gradient map'
const colors = {
  CMYK: [
    { c: 100, m: 100, y: 100, k: 1.23 },
    { c: 100, m: 100, y: 100, k: 1.24 },
    { c: 5.13, m: 7.59, y: 40.87, k: 0.45 },
  ],
  Lab: [
    { l: 33.52, a: 72.84, b: -26.49 },
    { l: 48.65, a: 1.28, b: -67.24 },
    { l: 83.21, a: -52.84, b: 77.83 },
  ],
  RGB: ['#923d6a', '#73b9a2', '#cfd269'],
}
const rows = []
for (const [mode, swatches] of Object.entries(colors)) {
  if (align && mode !== 'CMYK') continue
  for (const depth of mode === 'RGB' ? [8, 16, 32] : [8, 16]) {
    const label = mode.toLowerCase() + depth
    const name = 'edge-map-ink-' + label
    const file = name + (depth === 16 ? '.psb' : '.psd')
    let d = second
      ? open(read(join(root, 'returned', name + '.psd')))
      : create(660, 300, '#654398', { mode, depth, psb: depth === 16 })
    const wrapped = depth === 32
    let parent, content
    if (!second) {
      if (mode === 'RGB') edit(d, { op: 'colorProfile', action: 'assign', profile: 'display-p3' })
      for (const [i, color] of ['#000000', '#454545', '#c9c9c9', '#ffffff'].entries())
        edit(d, {
          op: 'fill',
          id: d.layers[0].id,
          color,
          selection: { x: i * 165, y: 0, width: 165, height: 300 },
        })
      edit(d, {
        op: 'adjustment',
        kind,
        name: 'Ramp',
        gradient: {
          name: 'Ink',
          method: 'classic',
          smoothness: 0,
          stops: swatches.map((color, i) => ({ color, offset: i / 2 })),
        },
      })
      if (wrapped) {
        // Photoshop 27.4 discards an unwrapped 32-bit grdm on save.
        write(join(root, 'direct-' + label + '.psd'), save(d), { flag: 'wx' })
        edit(d, { op: 'rect', x: 2, y: 2, width: 28, height: 12, color: '#408ca1' })
        d = protectedCopy(d).doc
      }
    } else {
      if (wrapped) {
        parent = d
        content = await openContents(parent, parent.layers[0])
        d = content.doc
      }
      const l = d.layers.at(-1)
      const g = mapRamp(l.adjustment, d)
      const s = g.stops[0]
      s.offset = 0.75
      if (mode === 'CMYK') s.nativeColor.k = 17.36
      if (mode === 'Lab') s.nativeColor.a = -89.31
      if (mode === 'RGB') s.color = workingStop(d, '#af5248')
      s.midpoint = 0.37
      edit(d, { op: 'editAdjustment', kind, id: l.id, gradient: g })
      if (wrapped) {
        edit(parent, updateContents(parent.layers[0].id, d, content.file))
        d = parent
      }
    }
    if (align) {
      const copy = mapInkCopy(d)
      assert.equal(copy.stats.components, 3)
      assert.equal(copy.stats.stops, 2)
      assert.equal(mapInkPlan(d).components, 3)
      d = copy.doc
    }
    let bytes = save(d, { psb: depth === 16 })
    if (depth === 16) bytes = photoshopCopy16(bytes).bytes
    const e = verifySaved(d, bytes)
    assert.equal(e.layers.length, 2)
    if (align) assert.equal(mapInkPlan(e).components, 0)
    const master = wrapped ? (await openContents(e, e.layers[0])).doc : e
    const g = mapRamp(master.layers.at(-1).adjustment, master)
    if (mode === 'CMYK' && !second) assert.equal(g.stops[0].color, g.stops[1].color)
    if (second) assert.equal(g.stops[1].offset, 0.75)
    write(join(folder, file), bytes, { flag: 'wx' })
    rows.push({ file, name, label, mode, depth, second, swatches })
  }
}
write(join(folder, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' gradient map ink fixtures')
