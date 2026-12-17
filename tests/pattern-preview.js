// Pair unsmoothed layer records with the former reduced merged page.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifySaved } from '../core/audit.js'
import { makePattern, writePAT } from '../core/pattern-library.js'
import { scanPSD } from '../core/preserve.js'
import { createDocument as create, applyOperation as edit, saveDocument as save, openDocument as open,
  snapshot, locate } from '../core/document.js'
export function legacyTile(target = 'overlay', percent = 81, opt = {}) {
  const d = create(131, 97, '#ccbbee')
  const w = opt.odd ? 29 : 32, h = opt.odd ? 23 : 32
  const data = new Uint8Array(4 * w * h)
  for (let i = 0; i < data.length; i++)
    data[i] = i % 4 === 3 ? 255 : opt.flat ? 90 : (i * 47 + Math.floor(i / 23) * 139) % 227
  const pattern = makePattern(w, h, data, 'Test weave')
  edit(d, { op: 'pattern', action: 'import', bytes: writePAT([pattern]) })
  const options = { patternId: d.activePattern, scale: percent / 100 }
  let id
  if (target === 'overlay') {
    id = edit(d, { op: 'duplicate', id: d.layers[0].id, name: 'Test weave' })
    edit(d, { op: 'effect', kind: 'patternOverlay', id, ...options, opacity: 1, blendMode: 'normal',
      align: true, phaseX: -5, phaseY: 3 })
  } else id = edit(d, { op: 'patternLayer', ...options, x: -5, y: 3, name: 'Test weave' })
  const layer = locate(d, id).l
  const paint = target === 'overlay' ? layer.effects.patternOverlay : layer.vectorFill
  if (!opt.explicit) delete paint.angle
  const bytes = save(d)
  if (opt.modern) return bytes
  const twin = open(bytes)
  edit(twin, { op: 'pattern', action: 'smooth', target, id })
  const variant = save(twin)
  const a = scanPSD(bytes), b = scanPSD(variant)
  if (a.channels !== b.channels) throw Error('Different merged channel counts')
  return Buffer.concat([bytes.subarray(0, a.composite), variant.subarray(b.composite)])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  const rows = []
  function write(dir, file, data) {
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, dir, file), data, { flag: 'wx' })
  }
  for (const target of ['overlay', 'fill']) {
    for (const percent of [81, 67, 33, 18, 9, 1]) {
      const file = target + '-' + percent + '.psd'
      const input = legacyTile(target, percent, { odd: percent % 3 === 0 })
      write('old', file, input)
      const d = open(input)
      const layer = d.layers.at(-1)
      const { id, patternSampling: hint } = layer
      assert.equal(hint.target, target)
      const labeled = snapshot(d)
      edit(labeled, { op: 'rect', x: 47, y: 24, width: 23, height: 17, color: '#365779' })
      const copy = save(labeled)
      assert.equal(locate(verifySaved(labeled, copy), id).l.patternSampling.patternId, hint.patternId)
      write('paint', file, copy)
      const result = edit(d, { op: 'pattern', action: 'smooth', target, id })
      assert.equal(result, id)
      const bytes = save(d)
      verifySaved(d, bytes)
      write('input', file, bytes)
      rows.push({ file, target, percent, ...hint })
    }
  }
  write('input', 'cases.json', JSON.stringify(rows))
}
