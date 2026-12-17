// Synthetic grdm color coordinates and repeatable plate ramps. Supply local
// CMYK ICC files as optional arguments. Profiles stay inside test PSDs.
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { applyOperation as edit, saveDocument as save, openDocument as open } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import assert from 'node:assert/strict'
import { mapRamp } from '../core/gradient-map.js'
import { toneRamp } from './tone-samples.js'
import { sunset } from './map-fixture.js'

const kind = 'gradient map'
const methods = ['classic', 'linear', 'perceptual', 'smooth']
const [, , root = 'output/gradient-process', ...files] = process.argv
const second = files[0] === '--edit'
const folder = second ? join(root, 'edited') : root
const path = join(folder, 'input')
mkdir(folder)
mkdir(path)
const rows = []
function saveCase(d, profile, i, label, psb) {
  const { mode, depth } = d
  const a = d.layers[1].adjustment
  const method = a.method ?? 'classic'
  const file =
    (psb ? 'edge-' : '') + ['map', profile, mode.toLowerCase() + depth, i].join('-') + (psb ? '.psb' : '.psd')
  let bytes = save(d, { psb })
  if (depth === 16) bytes = photoshopCopy16(bytes).bytes
  verifySaved(d, bytes)
  write(join(path, file), bytes, { flag: 'wx' })
  rows.push({
    file,
    mode,
    depth,
    profile,
    second,
    i,
    label,
    method,
    reverse: !!a.reverse,
    count: a.colorStops.length,
    profileHash: profile === 'none' ? null : createHash('sha256').update(d.profile.bytes).digest('hex'),
  })
}
// Include all corners, mid-level combinations, single zero plates, and
// irregular rich blacks. Each pair spans 512 of the 32768 working steps.
function inkTable() {
  let u = 25468213
  function rand() {
    return (u = (Math.imul(u, 1664525) + 1013904223) >>> 0) >>> 24
  }
  return Array.from({ length: 65 }, (_, i) => {
    let v = [rand(), rand(), rand(), rand()]
    if (i < 16) v = v.map((_, k) => 255 * ((i >> k) & 1))
    else if (i < 32) v = v.map((_, k) => 127 * ((i >> k) & 1))
    else if (i < 40) v = v.map((n, k) => (k === (i & 3) ? 0 : n))
    const [c, m, y, k] = v
    return { location: i / 64, midpoint: 0.5, color: { c, m, y, k } }
  })
}
function series(mode, depth, profile = 'none', profileData) {
  const base = toneRamp(mode, depth)
  if (profileData) edit(base, { op: 'colorProfile', action: 'assign', profileData })
  const original = save(base)
  function create(spec) {
    const d = open(original)
    edit(d, { op: 'adjustment', kind, ...spec })
    return d
  }
  const settings = { from: '#22354a', to: '#e79952', method: 'classic', dither: false }
  saveCase(create({ settings }), profile, 0, 'pair', false)
  const modern = mode !== 'CMYK' || profileData
  for (const [i, method] of methods.entries()) {
    if (i && !modern) continue
    const gradient = {
      ...sunset,
      method,
      dither: false,
      opacityStops: [
        { offset: 0, opacity: 0 },
        { offset: 1, opacity: 0 },
      ],
    }
    saveCase(create({ gradient }), profile, 1 + i, 'zero-opacity', i === 1)
    if (mode === 'CMYK') {
      const d = create({ settings: { ...settings, method } })
      const a = d.layers[1].adjustment
      a.colorStops = inkTable()
      a.smoothness = 0
      saveCase(d, profile, 5 + i, 'press', i === 3)
    }
  }
  if (mode === 'Lab') {
    const d = create({ settings })
    for (const s of d.layers[1].adjustment.colorStops) s.color = { l: 0.78, a: 0.36, b: -0.68 }
    saveCase(d, profile, 9, 'axis', true)
  }
}
if (second) {
  for (const r of JSON.parse(read(join(root, 'input', 'cases.json')))) {
    assert.match(r.file, /^[a-z0-9-]+\.(psd|psb)$/)
    const d = open(read(join(root, 'returned', r.file.replace(/\.psb$/, '.psd'))))
    const layer = d.layers[1]
    const g = mapRamp(layer.adjustment, d)
    const original = layer.adjustment.colorStops.map((s) => s.color)
    g.reverse = !g.reverse
    g.stops[1].midpoint = 0.39
    edit(d, { op: 'editAdjustment', id: layer.id, kind, gradient: g })
    assert.deepEqual(
      layer.adjustment.colorStops.map((s) => s.color),
      original,
      r.file,
    )
    saveCase(d, r.profile, r.i, r.label, r.file.endsWith('.psb'))
  }
} else
  for (const depth of [8, 16]) {
    for (const mode of ['RGB', 'Grayscale', 'Lab', 'CMYK']) series(mode, depth)
    for (const [j, f] of files.entries()) series('CMYK', depth, 'icc' + (j + 1), read(f))
  }
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' gradient maps')
