// Raster paint underneath the matching editable Photoshop fill. First
// compare against native live recomposition, then edit the pixel layer in
// the returned PSD and turn off the reference. No imported user artwork.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const [, , root, ...args] = process.argv
if (!root) throw Error('Supply a new directory')
const second = args.includes('--edit')
const profile = args.includes('--profile') ? read(args[args.indexOf('--profile') + 1]) : null
const dir = join(root, second ? 'edited' : '', 'input')
mkdir(dir, { recursive: true })
const rows = []
const swatches = {
  CMYK: [
    { c: 0, m: 0, y: 0, k: 100 },
    { c: 0, m: 0, y: 0, k: 0 },
    { c: 87.5, m: 5, y: 37.67, k: 11.25 },
    { c: 7, m: 100, y: 87, k: 3.5 },
  ],
  Lab: [
    { l: 45, a: 105, b: -109 },
    { l: 70, a: -103, b: 119 },
    { l: 78, a: 0, b: 0 },
    { l: 39.25, a: 90, b: -82 },
  ],
  RGB: ['#000000', '#ffffff', '#17c986', '#f342ae'],
}
const width = 1024,
  height = 32
for (const [mode, depth] of [
  ['CMYK', 8],
  ['CMYK', 16],
  ['Lab', 8],
  ['Lab', 16],
  ['RGB', 16],
  ['RGB', 32],
]) {
  const colors = swatches[mode]
  for (const method of ['classic', 'linear', 'perceptual', 'smooth', 'coverage']) {
    if (mode === 'CMYK' && !profile && !['classic', 'coverage'].includes(method)) continue
    const name = 'edge-area-' + mode.toLowerCase() + depth + '-' + method
    const psb = method === 'linear' || method === 'coverage'
    const file = name + (psb ? '.psb' : '.psd')
    const d = second
      ? open(read(join(root, 'returned', name + '.psd')))
      : create(width, height, '#ffffff', { mode, depth, psb })
    if (mode === 'CMYK' && !second && profile)
      edit(d, { op: 'colorProfile', action: 'assign', profileData: profile })
    const id = second ? d.layers[1].id : edit(d, { op: 'layer', name: 'Pixels' })
    if (!second) {
      const alpha = method === 'coverage'
      const gradient = {
        angle: 0,
        method: alpha ? 'classic' : method,
        stops: (method === 'classic' ? colors.slice(0, 2) : colors).map((color) => ({ color })),
        ...(alpha
          ? {
              opacityStops: [
                { offset: 0, opacity: 0.25 },
                { offset: 1, opacity: 0.85 },
              ],
            }
          : {}),
      }
      edit(d, { op: 'gradient', id, gradient })
      const ref = edit(d, { op: 'gradientLayer', name: 'Reference', gradient })
      // For nonopaque samples, do not stack the same ramp twice.
      if (alpha) edit(d, { op: 'set', id, visible: false })
      assert.equal(d.layers.at(-1).id, ref)
    } else {
      assert.equal(d.layers[1].name, 'Pixels')
      assert.equal(d.layers[2].name, 'Reference')
      edit(d, { op: 'set', id: d.layers[2].id, visible: false })
      edit(d, { op: 'set', id, visible: true })
      const selection = { x: 31, y: 4, width: 140, height: 24 }
      edit(d, { op: 'fill', id, selection, color: colors[2], preserveAlpha: true })
      edit(d, {
        op: 'strokeSelection',
        id,
        selection,
        color: colors[3],
        position: 'inside',
        width: 3,
        preserveAlpha: true,
      })
      // Keep the test deterministic for display colors that clip to the
      // same RGB value in a gamut-limited viewer.
      edit(d, {
        op: 'bucket',
        id,
        x: 110,
        y: 14,
        tolerance: 0,
        antialias: false,
        color: colors[0],
        selection: { x: 108, y: 9, width: 58, height: 14 },
        preserveAlpha: true,
      })
      edit(d, {
        op: 'fill',
        id,
        color: colors[1],
        selection: { x: 204, y: 9, width: 5, height: 1, mask: Uint8Array.from([0, 60, 127, 191, 255]) },
        preserveAlpha: true,
      })
    }
    const bytes = save(d)
    const e = verifySaved(d, bytes)
    assert.equal(e.layers.length, 3)
    assert.equal(e.layers[1].type, 'pixel')
    assert.equal(e.layers[2].vectorFill.type, 'solid')
    write(join(dir, file), bytes, { flag: 'wx' })
    rows.push({ name, file, mode, depth, method, colors, psb: !!e.psb, second })
  }
}
write(join(dir, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' samples')
