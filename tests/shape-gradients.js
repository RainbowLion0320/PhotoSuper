// Generate live gradient and outline swatches. A supplied press profile
// is used in memory. Only its content hash and a generic label are logged.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { shapeInfo } from '../core/shape-edit.js'
import { verifySaved } from '../core/audit.js'
const swatches = {
  Lab: [
    { l: 26.31, a: 84.71, b: -110.21 },
    { l: 90, a: 18, b: 87 },
    { l: 29.64, a: -11.45, b: -51.39 },
    { l: 66.98, a: -98.5, b: 11.4 },
  ],
  CMYK: [
    { c: 99.5, m: 3.7, y: 0.26, k: 5.13 },
    { c: 12, m: 8.28, y: 98.53, k: 0 },
    { c: 38.9, m: 90, y: 81, k: 25.06 },
    { c: 86, m: 0, y: 52.48, k: 0.5 },
  ],
}
function spramp(mode, method = 'classic') {
  const stops = swatches[mode].map((color, i) => ({
    color,
    offset: [0, 0.25, 0.625, 1][i],
    midpoint: [0.5, 0.25, 0.83, 0.5][i],
  }))
  return { stops, angle: 0, method, smoothness: 0.6, name: mode }
}

const [, , base, ...args] = process.argv
if (!base) throw Error('Supply a new directory')
const second = args.includes('--edit')
const root = second ? join(base, 'edited') : base
const host = join(base, 'returned')
const panel = args.includes('--profile') ? read(args[args.indexOf('--profile') + 1]) : null
const hash = panel && createHash('sha256').update(panel).digest('hex')
mkdir(root, { recursive: true })
const folder = join(root, 'input')
mkdir(folder, { recursive: true })
const rows = []
const methods = ['classic', 'linear', 'perceptual', 'smooth']
function setProfile(doc, model) {
  if (model === 'press' && !second) edit(doc, { op: 'colorProfile', action: 'assign', profileData: panel })
  if (model === 'working') edit(doc, { op: 'colorProfile', action: 'working', profileData: panel })
}
function run(model, depth, z, type) {
  const method = methods[z]
  const mode = model === 'lab' ? 'Lab' : 'CMYK'
  const psb = type === 'outline' || z === 1
  const stem = ['edge', 'ramp', model + depth, type, z].join('-')
  const file = stem + (psb ? '.psb' : '.psd')
  const outline = type === 'outline'
  const alpha = type === 'alpha'
  const d = second
    ? open(read(join(host, stem + '.psd')))
    : create(outline ? 1024 : 4096, outline ? 72 : 8, null, { mode, depth, psb })
  setProfile(d, model)
  const gradient = spramp(mode, method)
  const originals = gradient.stops.map((s) => s.color)
  if (type === 'hex') {
    const hex = ['#2979cf', '#ecbd36', '#5a1247', '#15bf87']
    for (let j = 0; j < hex.length; j++) gradient.stops[j].color = hex[j]
  }
  if (alpha)
    Object.assign(gradient, {
      opacityStops: [
        { offset: 0, opacity: 0.92 },
        { offset: 0.5, opacity: 0.31 },
        { offset: 1, opacity: 0.7 },
      ],
      dither: true,
    })
  if (outline) Object.assign(gradient, { angle: 17, scale: 0.85, reverse: true })
  let actual = gradient
  if (!second) {
    if (outline)
      edit(d, {
        op: 'shape',
        kind: 'rectangle',
        name: 'Live',
        x: 12,
        y: 12,
        width: 1000,
        height: 48,
        color: '#ffffff',
        strokeGradient: gradient,
        strokeWidth: 12,
        position: 'inside',
      })
    else edit(d, { op: 'gradientLayer', name: 'Live', gradient })
  } else {
    const l = d.layers.at(-1)
    assert.equal(l.name, 'Live')
    const v = shapeInfo(d, l)
    const g = outline ? v.strokeGradient : v.gradient
    assert.equal(g.stops.length, 4)
    if (type !== 'hex')
      assert.deepEqual(
        g.stops.map((s) => s.nativeColor),
        originals,
      )
    assert.equal(g.method, method)
    const stops = g.stops.map((s) => ({ ...s }))
    stops[2].offset = 0.75
    stops[1].midpoint = 0.44
    const value =
      mode === 'CMYK' ? { c: 22, m: 70.01, y: 49.18, k: 20.25 } : { l: 57.15, a: -25.13, b: 41.12 }
    delete stops[1].nativeColor
    stops[1].color = value
    actual = { ...g, stops, reverse: !g.reverse }
    edit(
      d,
      outline
        ? { op: 'editShape', id: l.id, strokeGradient: actual }
        : { op: 'gradientLayer', id: l.id, gradient: actual },
    )
  }
  const bytes = save(d, { psb })
  verifySaved(d, bytes)
  const reopened = open(bytes)
  if (model === 'working') assert.ok(!reopened.profile)
  const l = reopened.layers.at(-1)
  const info = shapeInfo(reopened, l)
  const g = outline ? info.strokeGradient : info.gradient
  assert.equal(g.method, method)
  assert.equal(g.stops.length, 4)
  const colors = actual.stops.map((s) => s.nativeColor || s.color)
  assert.deepEqual(
    g.stops.map((s) => s.nativeColor || s.color),
    colors,
  )
  write(join(folder, file), bytes, { flag: 'wx' })
  rows.push({
    file,
    stem,
    model,
    mode,
    depth,
    type,
    method,
    colors,
    psb,
    second,
    icc: model === 'press' || model === 'working' ? hash : null,
  })
}
for (const model of ['lab', 'generic', ...(panel ? ['press', 'working'] : [])])
  for (const depth of [8, 16]) {
    for (let z = 0; z < 4; z++) {
      if (model === 'generic' && z !== 0) continue
      for (const type of ['native', 'hex', 'alpha', 'outline']) {
        if (model === 'generic' && type === 'hex') continue
        run(model, depth, z, type)
      }
    }
  }
write(join(folder, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
if (!second) {
  const ui = join(root, 'ui')
  mkdir(ui)
  for (const mode of ['Lab', 'CMYK']) {
    const d = create(440, 312, '#ffffff', { mode, depth: 16 })
    if (mode === 'CMYK' && panel) setProfile(d, 'press')
    const g = spramp(mode)
    edit(d, {
      op: 'shape',
      kind: 'rectangle',
      name: 'Spectrum',
      gradient: g,
      x: 36,
      y: 44,
      width: 318,
      height: 190,
      strokeGradient: { ...g, angle: 30 },
      strokeWidth: 18,
      position: 'outside',
    })
    write(join(ui, 'stop-' + mode + '.psd'), save(d), { flag: 'wx' })
  }
}
console.log(rows.length, 'documents')
