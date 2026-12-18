// Synthetic Photoshop reopen kit. The canvas has both hard corners and
// 16 coverage levels on thin stems. No existing document is submitted.
import '../cli/engine.js'
import { writePsd } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withEnums } from '../core/psd-enums.js'
import { createDocument, applyOperation as edit, openDocument, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const px = (value) => ({ value, units: 'Pixels' })
const black = { r: 0, g: 0, b: 0 }
const white = { r: 255, g: 255, b: 255 }
const red = { r: 255, g: 0, b: 0 }
const contour = { name: 'Linear', curve: [{ x: 0, y: 0 }, { x: 255, y: 255 }] }
const standard = { enabled: true, present: true, showInDialog: true, blendMode: 'normal', opacity: 1 }
const shadow = {
  ...standard, opacity: 0.75, useGlobalLight: true, angle: 90, distance: px(3), choke: px(0),
  size: px(5), noise: 0, antialiased: true, contour, layerConceals: true, color: black,
}
const stroke = { ...standard, position: 'outside', fillType: 'color', color: red, size: px(4), overprint: false }
const glow = {
  ...standard, technique: 'softer', choke: px(0), size: px(5), jitter: 0, antialiased: false,
  contour, range: 0.5, source: 'edge', color: white,
}
const bevel = {
  enabled: true, present: true, showInDialog: true, highlightBlendMode: 'screen', highlightColor: white,
  highlightOpacity: 0.75, shadowBlendMode: 'multiply', shadowColor: black, shadowOpacity: 0.75,
  technique: 'smooth', style: 'pillow emboss', useGlobalLight: true, angle: 120, altitude: 30,
  strength: 1, size: px(5), direction: 'up', contour, antialiasGloss: false, soften: px(0),
  useShape: false, useTexture: false,
}
const gradient = {
  type: 'solid', name: 'Edge', smoothness: 1, style: 'radial', dither: false, reverse: false,
  angle: 0, scale: 0.93, align: false, offset: { x: 0, y: 0 },
  colorStops: [
    { color: red, location: 0, midpoint: 0.5 }, { color: red, location: 0.7, midpoint: 0.5 },
    { color: { r: 192, g: 1, b: 204 }, location: 1, midpoint: 0.5 },
  ],
  opacityStops: [1, 0.85, 0.7].map((opacity, i) => ({ opacity, location: [0, 0.7, 1][i], midpoint: 0.5 })),
}
const grade = { ...stroke, fillType: 'gradient', gradient }
const ramp = {
  ...gradient, scale: 1, align: true, angle: 90,
  colorStops: [black, white].map((color, location) => ({ color, location, midpoint: 0.5 })),
  opacityStops: [0, 1].map((location) => ({ opacity: 1, location, midpoint: 0.5 })),
}

function plane(size, color, stems = false) {
  const c = surface(size, size)
  const ctx = c.getContext('2d')
  ctx.fillStyle = color
  ctx.fillRect(0, 0, size, size)
  if (!stems) return c
  const p = ctx.getImageData(0, 0, size, size)
  for (let i = 0; i < size * size; i++) {
    const x = i % size, y = Math.floor(i / size)
    if (Math.min(x, y, size - 1 - x, size - 1 - y) === 0) p.data[i * 4 + 3] = 17 * (1 + ((x + y) % 15))
    if (y > 15 && y < 85 && x >= 12 && x <= 88) {
      if (x % 10 < 5) p.data[i * 4 + 3] = 0
      if (x % 10 === 5 || x % 10 === 9) p.data[i * 4 + 3] = 17 * (y % 16)
    }
  }
  ctx.putImageData(p, 0, 0)
  return c
}

function card(items, { altitude = 40, angle = -170, stems = true, ink = '#777777', paper = '#ffffff', psb = false } = {}) {
  const canvas = plane(100, ink, stems)
  const children = [{ name: 'Paper', canvas: plane(200, paper) }]
  for (const [i, effects] of items.entries())
    children.push({ name: 'Sample ' + i, left: 50, top: 50, canvas, effects: { scale: 1, ...effects } })
  const imageResources = { globalAngle: angle, globalAltitude: altitude }
  const bytes = withEnums(() => writePsd({ width: 200, height: 200, children, imageResources }, { psb }))
  const d = openDocument(new Uint8Array(bytes))
  edit(d, { op: 'rebuildComposite' })
  return d
}

function vectorCase(clipped, position = clipped ? 'outside' : 'inside', technique) {
  const d = createDocument(100, 90, '#244262')
  const stops = [{ color: '#e0204a', opacity: 0 }, { color: '#ffe552', opacity: 0.75 }]
  const id = edit(d, { op: 'shape', kind: 'ellipse', x: 11, y: 9, width: 73, height: 62, strokeWidth: 0,
    ...(clipped ? { color: '#33aa22' } : { gradient: { stops, angle: 90 } }) })
  if (clipped) {
    edit(d, { op: 'set', id, fillOpacity: 0.11 })
    edit(d, { op: 'blending', id, blendClippedElements: false, blendInteriorElements: true })
    const clip = edit(d, { op: 'rect', name: 'Top', x: 0, y: 0, width: 90, height: 35, color: '#aa40dd' })
    edit(d, { op: 'set', id: clip, clipping: true })
  }
  edit(d, { op: 'effect', id, kind: 'stroke', color: '#0284ff', size: technique ? 5 : 3,
    position, overprint: false })
  if (technique) edit(d, {
    op: 'effect', id, kind: 'bevel', bevelStyle: 'stroke emboss', size: 3,
    altitude: 30, angle: 90, useGlobalLight: false, technique, highlightOpacity: 1,
    shadowOpacity: 1, highlightColor: '#ffffff', shadowColor: '#000000',
    highlightBlendMode: 'normal', shadowBlendMode: 'normal',
  })
  return d
}

// Build the reference independently of PhotoSuper's ramp evaluator.
// The translucent bottom third is never available for phase estimation.
export function overlayCard(corrupt = false) {
  const size = 128
  const canvas = plane(size, '#000000')
  const layer = plane(size, '#000000')
  const ctx = canvas.getContext('2d')
  const src = layer.getContext('2d')
  const p = ctx.getImageData(0, 0, size, size)
  const a = src.getImageData(0, 0, size, size)
  let random = 131072
  const grain = Uint8Array.from({ length: 16386 }, () => {
    random = (random * 16807) % 2147483647
    return random >>> 23
  }).subarray(2)
  const seeds = [1811, 610, 11978]
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const j = (y * size + x) * 4
      const alpha = y < 84 ? 255 : 178
      a.data[j + 3] = alpha
      for (let k = 0; k < 3; k++) {
        const threshold = grain[(seeds[k] + y * size) % 12281 + x]
        const value = Math.floor((255 * x) / size + threshold / 256)
        p.data[j + k] = Math.round((value * alpha) / 255)
      }
    }
  if (corrupt) p.data[0] = 255
  ctx.putImageData(p, 0, 0)
  src.putImageData(a, 0, 0)
  const paint = {
    ...standard, type: 'linear', angle: 0, scale: 1, dither: true, align: true,
    gradient: {
      type: 'solid', name: 'Light', smoothness: 0,
      colorStops: ramp.colorStops, opacityStops: ramp.opacityStops,
    },
  }
  const children = [
    { name: 'Paper', canvas: plane(size, '#000000') },
    { name: 'Ramp', canvas: layer, effects: { scale: 1, gradientOverlay: [paint] } },
  ]
  return openDocument(new Uint8Array(writePsd({ width: size, height: size, canvas, children })))
}

function wideBevel(altitude, angle = 0, size = 64, color = '#808080') {
  const doc = createDocument(256, 256, color)
  const id = edit(doc, { op: 'rect', x: 48, y: 48, width: 160, height: 160, color })
  edit(doc, {
    op: 'effect', id, kind: 'bevel', size, strength: 1, technique: 'smooth',
    bevelStyle: 'inner bevel', altitude, angle, useGlobalLight: false,
    highlightOpacity: 1, shadowOpacity: 1, highlightColor: '#ffffff', shadowColor: '#000000',
    highlightBlendMode: 'normal', shadowBlendMode: 'normal',
  })
  return doc
}

// Keep the color and opacity measurements independent. A band boundary
// can hide a sampling error when only the finished blend is compared.
function* contours() {
  const curves = {
    arc: [[0, 0], [164, 104], [255, 255]],
    s: [[0, 0], [32, 7], [64, 38], [96, 101], [128, 166], [159, 209], [191, 235], [223, 248], [255, 255]],
  }
  const positions = [0, 547 / 4096, 1]
  const stop = (i) => ({ location: positions[i], midpoint: 0.5 })
  const colorStops = [[255, 208.11673, 47], [255, 204.33074, 53], [250, 245.99611, 131.821]]
    .map(([r, g, b], i) => ({ color: { r, g, b }, ...stop(i) }))
  const opacityStops = [255, 228, 32].map((n, i) => ({ opacity: n / 255, ...stop(i) }))
  const multistop = { type: 'solid', name: 'Sun', smoothness: 1, colorStops, opacityStops }
  for (const [name, points] of Object.entries(curves)) {
    const contour = { name, curve: points.map(([x, y]) => ({ x, y })) }
    for (const antialiased of [false, true]) {
      const key = 'contour-' + name + (antialiased ? '-aa-' : '-')
      const edge = { ...glow, size: px(40), range: 0.43, contour, antialiased }
      delete edge.color
      const opacity = { ...multistop, colorStops: [0, 1].map((location) => ({ location, color: white, midpoint: 0.5 })) }
      const color = { ...multistop, opacityStops: ramp.opacityStops }
      for (const [mode, gradient] of [['alpha', opacity], ['color', color], ['normal', multistop]]) {
        yield [key + mode + '.psd', card([{ outerGlow: { ...edge, gradient } }], { paper: '#000000' })]
      }
      const lit = { ...edge, gradient: multistop, blendMode: 'hard light', opacity: 0.75 }
      yield [key + 'blend.psd', card([{ outerGlow: lit }], { paper: '#bee9fe' })]
      const displaced = { ...shadow, distance: px(7), contour, antialiased, opacity: 1 }
      for (const type of ['dropShadow', 'innerShadow'])
        yield [key + type.toLowerCase() + '.psd', card([{ [type]: [displaced] }], { ink: '#ffffff' })]
    }
  }
}

export function* effectEdges() {
  const sharp = { angle: 90, altitude: 30, stems: false, ink: '#000000' }
  const combined = { bevel, stroke: [grade], dropShadow: [shadow] }
  const hairline = {
    ...grade, position: 'center', size: px(1),
    gradient: { ...gradient, style: 'shapeburst', align: true },
  }
  yield ['band-hairline.psd', card([{ stroke: [hairline] }])]
  yield ['pillow.psd', card([combined])]
  yield ['edge-pillow.psb', card([combined], { psb: true })]
  for (const altitude of [45, 75, 80, 85]) yield ['wide-' + altitude + '.psd', wideBevel(altitude)]
  // Red and green isolate the highlight and shadow. The blue midtone
  // also checks how the two quantized transfer curves are composited.
  for (const [size, angle, altitude] of [[7, 90, 30], [41, 120, 30], [64, 0, 45], [51, -170, 30]])
    yield ['channels-' + size + '.psd', wideBevel(altitude, angle, size, '#00ff80')]
  const overlay = overlayCard()
  edit(overlay, { op: 'rebuildComposite' })
  yield ['legacy-overlay.psd', overlay]
  for (const style of ['inner bevel', 'outer bevel', 'emboss', 'pillow emboss', 'stroke emboss'])
    for (const technique of ['smooth', 'chisel hard', 'chisel soft']) {
      const key = (style + '-' + technique).replaceAll(' ', '-')
      const fx = { bevel: { ...bevel, style, technique, size: px(7), shadowOpacity: 0.5, highlightOpacity: 0.5 } }
      if (style === 'stroke emboss') fx.stroke = [stroke]
      yield [key + '.psd', card([fx], { angle: 90, altitude: 30 })]
    }
  for (const position of ['center', 'outside', 'inside']) {
    for (const technique of ['smooth', 'chisel hard', 'chisel soft']) {
      const key = 'path-' + position + '-' + technique.replace(' ', '-')
      yield [key + '.psd', vectorCase(false, position, technique)]
    }
    const s = { ...grade, position, size: px(4), gradient: { ...ramp, style: 'shapeburst' } }
    yield ['burst-' + position + '.psd', card([{ stroke: [s] }])]
    for (const reverse of [true, false]) {
      const frame = {
        ...grade, position, size: px(5),
        gradient: { ...gradient, style: 'shapeburst', reverse },
      }
      yield ['band-' + position + (reverse ? '-reverse' : '') + '.psd', card([{ stroke: [frame] }])]
    }
    yield ['lit-' + position + '.psd', card([{ stroke: [{ ...stroke, position }],
      bevel: { ...bevel, style: 'stroke emboss', size: px(7) } }])]
  }
  yield ['stack.psd', card(['shapeburst', 'radial', 'angle', 'diamond', 'reflected'].map((style) =>
    ({ stroke: [{ ...grade, gradient: { ...ramp, style } }] })), sharp)]
  for (const amount of [3, 25, 100]) {
    const noise = amount / 100
    yield ['glow-' + amount + '.psd', card([{ innerGlow: { ...glow, noise },
      outerGlow: { ...glow, noise, color: black } }], sharp)]
    yield ['shadow-' + amount + '.psd', card([{ dropShadow: [{ ...shadow, noise }],
      innerShadow: [{ ...shadow, color: white, noise }] }], sharp)]
    yield ['grain-' + amount + '.psd', card([{ dropShadow: [{ ...shadow, opacity: noise, blendMode: 'dissolve' }] }], sharp)]
  }
  yield ['clipped-frame.psd', vectorCase(true)]
  yield ['transparent-fill.psd', vectorCase(false)]
  yield* contours()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, d] of effectEdges()) {
    const bytes = saveDocument(d)
    const copy = verifySaved(d, bytes)
    writeFileSync(join(dir, file), bytes)
    cases.push({ file, width: d.width, height: d.height, layers: copy.layers.length })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
  console.log(cases.length, 'synthetic edge fixtures')
}
