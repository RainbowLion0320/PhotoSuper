// Editable glow, overlay and frame fixtures. Only synthetic pixels.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { verifySaved } from '../core/audit.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { contourPresets as contours } from '../core/style-contour.js'
import { attachData } from '../core/precision.js'
import {
  createDocument as create,
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
} from '../core/document.js'
const [, , input = 'output/lighting', action] = process.argv
const second = action === '--edit'
const root = second ? join(input, 'edited') : input
const dst = join(root, 'input')
mkdir(root)
mkdir(dst)
const rows = []
const methods = ['classic', 'linear', 'perceptual', 'smooth']
const simple = (from = 1, to = 1) => ({
  stops: [
    { color: '#ff0000', opacity: from },
    { color: '#0000ff', opacity: to },
  ],
  smoothness: 0,
})
const multi = () => ({
  stops: [{ color: '#ff0000' }, { color: '#00ff00', offset: 0.4 }, { color: '#0000ff' }],
  smoothness: 0,
})
const ramp = () => ({
  stops: [{ color: '#fc2351' }, { color: '#4badeb', offset: 0.38 }, { color: '#cba509' }],
  opacityStops: [
    { offset: 0, opacity: 0.23 },
    { offset: 1, opacity: 0.92 },
  ],
  smoothness: 1,
})
function styles() {
  const items = []
  for (const kind of ['innerGlow', 'outerGlow']) {
    const values = [
      { size: 19, gradient: simple() },
      { size: 35, gradient: simple(1, 0), range: 0.05 },
      { size: 31, gradient: simple(0, 1), technique: 'precise' },
      { size: 31, gradient: multi() },
      { size: 52, gradient: multi(), range: 0.24 },
      { size: 35, gradient: multi(), range: 0.64, contour: contours['倒锥形'], antialiased: true },
      { size: 31, gradient: multi(), range: 0.35, contour: contours['反向'] },
      { size: 45, spread: 48, range: 0.9, technique: 'precise', gradient: multi() },
      { size: 35, spread: 100, range: 0.56, antialiased: true, color: '#ffffff' },
      { size: 27, range: 0.6, ...(kind === 'innerGlow' ? { source: 'center' } : {}), gradient: multi() },
      { size: 45, spread: 74, range: 0.57, gradient: multi() },
      { size: 35, range: 0.26, antialiased: true, contour: contours['圆弧'], color: '#ffffff' },
      ...methods.map((method) => ({ method, size: 31, gradient: ramp() })),
    ]
    for (const style of values) items.push({ kind, ...style })
  }
  for (const method of methods) {
    items.push({ kind: 'gradientOverlay', method, gradient: ramp(), angle: 0 })
    items.push({ kind: 'stroke', position: 'inside', method, size: 44, gradient: ramp(), angle: 0 })
  }
  for (const [position, size, edge] of [
    ['inside', 44],
    ['outside', 64],
    ['center', 43],
    ['outside', 25, true],
    ['inside', 16, true],
    ['center', 121, true],
  ])
    items.push({ kind: 'stroke', position, size, color: '#ffffff', edge })
  return items
}
function edgeAlpha(d, id) {
  const l = d.layers.at(-1),
    { width: w, height: h } = l.canvas
  const depth = d.depth
  const el = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8ClampedArray
  const data = new el(w * h * 4),
    max = depth === 32 ? 1 : depth === 16 ? 65535 : 255
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const a = x === 0 || x === w - 1 ? (y % 256) / 255 : 1
      data[i + 3] = depth === 32 ? a : Math.round(a * max)
    }
  const g = l.canvas.getContext('2d'),
    im = g.createImageData(w, h)
  for (let i = 3; i < data.length; i += 4) im.data[i] = Math.round((data[i] * 255) / max)
  g.putImageData(im, 0, 0)
  attachData(l.canvas, { width: w, height: h, data })
}

function style(layer, kind) {
  const fx = layer.effects[kind]
  return Array.isArray(fx) ? fx.find((e) => e.enabled && e.present !== false) : fx
}
function store(d, row) {
  let bytes = save(d, { psb: row.file.endsWith('.psb') })
  if (d.depth === 16) bytes = photoshopCopy16(bytes).bytes
  const fresh = verifySaved(d, bytes)
  const effect = style(fresh.layers.at(-1), row.kind)
  assert.ok(effect?.enabled)
  if (row.size != null) assert.equal(effect.size.value, row.size)
  if (row.colors) assert.equal(effect.gradient.colorStops.length, row.colors)
  write(join(dst, row.file), bytes, { flag: 'wx' })
  rows.push(row)
}
function generate(s, i, depth) {
  const { edge, kind, ...params } = s
  const w = edge ? 276 : 221,
    h = edge ? 279 : 187
  const margin = edge
    ? Math.ceil(s.size / 2) + 5
    : kind === 'outerGlow'
      ? 56
      : kind === 'stroke' && s.position === 'outside'
        ? 70
        : kind === 'stroke' && s.position === 'center'
          ? 28
          : 13
  const d = create(w, h, '#000000', { depth })
  const id = edit(d, {
    op: 'rect',
    name: 'Light',
    color: '#000000',
    x: margin,
    y: margin,
    width: w - 2 * margin,
    height: h - 2 * margin,
  })
  if (edge) edgeAlpha(d, id)
  edit(d, { op: 'effect', id, kind, opacity: 1, blendMode: 'normal', ...params })
  const psb = i % 3 === 0
  const file =
    (psb ? 'edge-' : '') + 'light-' + kind.toLowerCase() + '-' + depth + '-' + i + (psb ? '.psb' : '.psd')
  const e = style(d.layers.at(-1), kind)
  store(d, {
    file,
    kind,
    i,
    depth,
    w,
    h,
    size: e.size?.value,
    position: e.position,
    opacity: 1,
    colors: e.gradient?.colorStops?.length,
    stops: e.gradient?.opacityStops?.length,
    range: e.range,
    method: e.interpolationMethod || e.gradient?.interpolationMethod,
  })
}
if (second) {
  for (const r of JSON.parse(read(join(input, 'input/cases.json')))) {
    const d = open(read(join(input, 'native', r.file.replace(/\.psb$/, '.psd'))))
    const layer = d.layers.at(-1),
      e = style(layer, r.kind)
    assert.ok(Math.abs(e.opacity - 0.62) < 0.0001, r.file)
    const size = r.size != null ? r.size + 3 : undefined
    const change = size != null ? { size } : { angle: 27 }
    edit(d, { op: 'effect', id: layer.id, kind: r.kind, ...change })
    store(d, { ...r, opacity: 0.62, ...change })
  }
} else {
  for (const depth of [8, 16, 32]) for (const [i, s] of styles().entries()) generate(s, i, depth)
}
write(join(dst, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' editable lighting cases')
