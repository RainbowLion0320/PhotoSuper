// Run before and after tests/photoshop-reopen.jsx. The second run edits
// the Photoshop-saved layers and produces a fresh test tree in edited/.
import '../cli/engine.js'
import { existsSync, readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  surface,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

const root = process.argv[2],
  second = existsSync(join(root, 'returned'))
const dir = second ? join(root, 'edited') : root
mkdir(dir)
const out = join(dir, 'input')
mkdir(out)
const rows = []
function channels(bytes) {
  const rec = scanPSD(bytes).records
  return rec.map((r) => Buffer.from(bytes.subarray(r.dataStart, r.dataEnd)))
}
function keep(name, d, type) {
  const file = name + '.psd',
    bytes = save(d)
  const v = verifySaved(d, bytes)
  if (second) assert.deepEqual(channels(bytes), channels(d.original), file)
  const bases = v.layers
    .filter((l) => l.name.startsWith('Base '))
    .map((l) => ({
      name: l.name,
      grouped: l.blendClippendElements !== false,
      inside: !!l.blendInteriorElements,
      shape: l.transparencyShapesLayer !== false,
      mask: !!l.mask,
    }))
  rows.push({ file, type, width: d.width, height: d.height, depth: d.depth, count: v.layers.length, bases })
  write(join(out, file), bytes, { flag: 'wx' })
}
function clipCell(d, x, y, c) {
  let rect = (name, color, x1 = 0, y1 = 0, w = 24, h = 24) =>
    edit(d, { op: 'rect', name, color, x: x + x1, y: y + y1, width: w, height: h })
  let id = rect('Base ' + c.code, '#204080', 2, 2, 20, 20)
  if (c.mask) {
    const l = d.layers.at(-1)
    l.canvas = surface(20, 20)
    const ctx = l.canvas.getContext('2d')
    ctx.fillStyle = 'rgba(32,64,128,.5)'
    ctx.fillRect(6, 0, 6, 20)
    ctx.fillStyle = '#204080'
    ctx.fillRect(12, 0, 8, 20)
    edit(d, { op: 'mask', id, x: 1, y: 0, width: 19, height: 24 })
    edit(d, { op: 'maskOptions', id, density: 0.6 })
  }
  edit(d, { op: 'set', id, opacity: c.opacity ?? 1, fillOpacity: c.fill ?? 1, blendMode: c.mode || 'normal' })
  edit(d, {
    op: 'blending',
    id,
    blendClippedElements: c.grouped,
    blendInteriorElements: c.interior,
    transparencyShapesLayer: c.shape !== false,
  })
  if (c.shadow)
    edit(d, {
      op: 'effect',
      id,
      kind: 'dropShadow',
      distance: 1,
      size: 1,
      opacity: 0.6,
      color: '#060514',
      angle: 45,
    })
  if (c.fx)
    edit(d, {
      op: 'effect',
      id,
      kind: 'solidFill',
      color: '#c03030',
      opacity: c.fx,
      blendMode: c.fxMode ?? 'normal',
    })
  if (c.kind) {
    let options = {
      op: 'effect',
      id,
      kind: c.kind,
      color: '#ffe670',
      opacity: 0.75,
      blendMode: 'normal',
      size: 4,
    }
    if (c.kind === 'satin' || c.kind === 'innerShadow') Object.assign(options, { distance: 3, angle: 90 })
    if (c.kind === 'stroke') Object.assign(options, { position: 'inside', size: 3, overprint: !!c.overprint })
    if (c.kind === 'bevel') options = { op: 'effect', id, kind: c.kind, size: 4 }
    edit(d, options)
  }
  if (c.clip === 0) return
  let clip = rect('Clip ' + c.code, '#20a060', 7, 1, 16, 17)
  edit(d, { op: 'set', id: clip, clipping: true, opacity: c.clip ?? 1, blendMode: c.clipMode || 'normal' })
}

function clipTests() {
  const combinations = [
    { fx: 1 },
    { fx: 0.5 },
    { fx: 0, mode: 'multiply' },
    { fx: 0.5, mode: 'multiply', clipMode: 'screen' },
    { fx: 0, mode: 'multiply', opacity: 0.6, fill: 0.4 },
    { fx: 0.5, mode: 'multiply', opacity: 0.6, fill: 0.4 },
    { fx: 1, opacity: 0.4, clip: 0.6 },
    {
      fx: 0.45,
      fxMode: 'multiply',
      mode: 'screen',
      clipMode: 'multiply',
      opacity: 0.55,
      clip: 0.53,
      fill: 0.7,
    },
    { mode: 'multiply', fill: 0.4, opacity: 0.7, clip: 0.52 },
    { mode: 'screen', clipMode: 'multiply', clip: 0.52, fill: 0.7 },
    { mode: 'multiply', fill: 0, opacity: 0.6, clip: 0.65 },
    {
      mode: 'multiply',
      fx: 0.5,
      fxMode: 'multiply',
      clipMode: 'screen',
      clip: 0.4,
      opacity: 0.5,
      fill: 0.45,
    },
    { mode: 'multiply', fx: 0.5, clip: 0.8, shape: true },
    { mode: 'multiply', fx: 0, clip: 0.8, shape: true },
    { mode: 'multiply', shadow: true, clip: 0.7, fill: 0.53 },
    { mode: 'overlay', shadow: true, clipMode: 'multiply', fill: 0.45, fx: 0.4 },
  ]
  const lighting = [
    { kind: 'innerShadow' },
    { kind: 'innerGlow' },
    { kind: 'satin' },
    { kind: 'bevel' },
    { kind: 'innerShadow', fx: 0.5, mode: 'multiply' },
    { kind: 'innerGlow', fx: 0.5, mode: 'multiply' },
    { kind: 'satin', fx: 0.5, mode: 'multiply' },
    { kind: 'bevel', fx: 0.5, mode: 'multiply' },
    { kind: 'stroke', mode: 'multiply' },
    { kind: 'stroke', mode: 'multiply', overprint: true },
    { kind: 'innerGlow', mode: 'multiply' },
    { kind: 'innerShadow', mode: 'multiply' },
    { kind: 'innerShadow', fx: 0.5, mode: 'multiply', fill: 0.4, opacity: 0.7 },
    { kind: 'innerGlow', fx: 0.5, mode: 'multiply', fill: 0.4, opacity: 0.7 },
    { kind: 'satin', fx: 0.5, mode: 'multiply', fill: 0.4, opacity: 0.7 },
    { kind: 'bevel', fx: 0.5, mode: 'multiply', fill: 0.4, opacity: 0.7 },
  ]
  for (const [group, cells] of [
    ['grid', combinations],
    ['lighting', lighting],
  ])
    for (let bg of ['clear', 'opaque'])
      for (let depth of [8, 16]) {
        const d = create(192, 192, bg === 'clear' ? undefined : '#8090e0', { depth })
        let code = 0
        for (let opts of cells)
          for (let grouped of [true, false])
            for (let interior of [false, true]) {
              clipCell(d, (code % 8) * 24, Math.floor(code / 8) * 24, { ...opts, grouped, interior, code })
              code++
            }
        keep(group + '-' + bg + '-' + depth, d, group)
      }
  // A disabled transparency shape can affect the entire canvas. Do
  // not put different settings side by side in one file.
  let code = 0
  for (let mask of [false, true])
    for (let fx of [0, 0.5])
      for (let grouped of [true, false])
        for (let interior of [false, true])
          for (let clip of [0, 0.75])
            for (let bg of [undefined, '#8090e0']) {
              const d = create(24, 24, bg)
              clipCell(d, 0, 0, { code, fx, grouped, interior, clip, mask, shape: false })
              keep('shape-' + code++, d, 'shape')
            }
}
function effects() {
  const sizes = Array.from({ length: 16 }, (_, i) => i).concat([18, 20, 22, 24])
  for (let kind of ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow'])
    for (let depth of [8, 16])
      for (let setting of kind === 'dropShadow'
        ? [0, 10, 20, 25, 33, 50, 66, 75, 90, 100]
        : kind.endsWith('Glow')
          ? [0, 25, 75]
          : [0]) {
        const spread = kind === 'dropShadow' ? setting : 0
        let d = create(560, 400, '#ffffff', { depth })
        for (let [i, size] of sizes.entries()) {
          let id = edit(d, {
            op: 'rect',
            name: 'S' + i,
            x: (i % 4) * 140 + 8,
            y: Math.floor(i / 4) * 80 + 8,
            width: 64,
            height: 64,
            color: '#ffffff',
          })
          let o = { op: 'effect', id, kind, blendMode: 'normal', color: '#000000', opacity: 1, spread, size }
          if (kind.endsWith('Glow') && setting)
            Object.assign(o, { technique: 'precise', range: setting / 100 })
          if (kind.endsWith('Shadow'))
            Object.assign(o, { distance: kind === 'dropShadow' ? 40 : 0, angle: 180 })
          edit(d, o)
        }

        keep(kind.toLowerCase() + '-' + depth + '-' + setting, d, 'blur')
      }
  const alphas = [1, 20, 62, 96, 127, 128, 135, 171, 240, 255]
  for (let type of ['seed', 'square', 'edge']) {
    let w = 100,
      h = 80,
      rs = [0, 1, 2, 4, 8, 12, 16, 23, 27, 32]
    let d = create(w * 10, h * rs.length, '#ffffff')
    for (let [i, size] of rs.entries()) {
      let id = edit(d, {
        op: 'rect',
        name: 'spot' + i,
        x: 8,
        y: h * i + 40,
        width: 1,
        height: 1,
        color: '#ffffff',
      })
      let sizePx = type === 'seed' ? 1 : 17,
        c = surface(9 * w + sizePx, sizePx),
        ctx = c.getContext('2d')
      for (let [j, alpha] of alphas.entries()) {
        ctx.fillStyle = 'rgba(255,255,255,' + alpha / 255 + ')'
        ctx.fillRect(w * j, 0, sizePx, sizePx)
        if (type === 'edge') {
          ctx.fillStyle = '#fff'
          ctx.fillRect(w * j, 0, sizePx - 1, sizePx)
        }
      }
      let l = d.layers.at(-1)
      l.canvas = c
      l.left -= sizePx - 1
      l.top -= sizePx - 1
      edit(d, {
        op: 'effect',
        id,
        kind: 'dropShadow',
        color: '#000000',
        opacity: 1,
        size,
        distance: 50,
        angle: 180,
        spread: 100,
        blendMode: 'normal',
      })
    }

    keep(type, d, 'spread')
  }
}
function fromHost() {
  const previous = JSON.parse(read(join(root, 'input', 'cases.json'), 'utf8'))
  for (const row of previous) {
    const original = read(join(root, 'returned', row.file)),
      d = open(original)
    assert.deepEqual(Buffer.from(save(d)), original)
    for (let l of d.layers) {
      if (l.name.startsWith('Base ')) {
        const before = row.bases.find((b) => b.name === l.name)
        edit(d, {
          op: 'blending',
          id: l.id,
          blendClippedElements: !before.grouped,
          blendInteriorElements: !before.inside,
        })
      } else if (l.name.startsWith('Clip ')) edit(d, { op: 'set', id: l.id, opacity: 116 / 255 })
      else if (/^S\d+$|^spot\d+$/.test(l.name)) {
        // Photoshop also serializes inactive default shadow and glow slots.
        const kind = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow'].find((k) =>
          [l.effects?.[k]].flat().some((e) => e && e.present !== false && e.enabled !== false),
        )
        assert.ok(kind, l.name)
        edit(d, { op: 'effect', id: l.id, kind, opacity: 0.7 })
      }
    }
    keep(row.file.slice(0, -4), d, row.type)
  }
}
if (second) fromHost()
else {
  clipTests()
  effects()
}
write(join(out, 'cases.json'), JSON.stringify(rows, null, 2), { flag: 'wx' })
console.log(
  out,
  rows.length,
  'files',
  rows.reduce((s, r) => s + r.bases.length, 0),
  'bases',
)
