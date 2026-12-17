// Synthetic, redistributable fixtures for desktop Photoshop. No external
// links, third-party artwork, scripts or local filenames are embedded.
import '../cli/engine.js'
import {
  applyOperation as act,
  createDocument,
  flatten,
  openDocument,
  renderDocument,
  saveDocument,
} from '../core/document.js'
import { byteSource } from '../core/large-source.js'
import { largeIndex } from '../core/large-index.js'
import { readWindow } from '../core/large-window.js'
import { returnWindow } from '../core/large-edit.js'
import { flipLarge } from '../core/large-version.js'
import { rawFixture } from '../tests/raw-fixture.js'
import { decodeCamera } from '../core/raw-decode.js'
import { developFrame } from '../core/raw-render.js'
import { developedDocument } from '../core/raw-record.js'
import { checkedPdf, pdfBook } from '../core/pdf-write.js'
import { placePdf } from '../core/pdf-import.js'
import { checkedTiff } from '../core/tiff-write.js'
import { verifySaved } from '../core/audit.js'
import { alignFixture, focusFixture } from '../tests/align-fixture.js'
import { statisticalFixture } from '../tests/stack-fixture.js'
import { hdrScene } from '../tests/combine-fixture.js'
import { lightDocument } from '../tests/light-fixture.js'
import { lutDocument } from '../tests/lut-fixture.js'
import { hueCard } from '../tests/hue-fixture.js'
import { mapCard } from '../tests/map-fixture.js'
import { hdrCard } from '../tests/hdr-fixture.js'
import { inkCard, inkChanges } from '../tests/ink-fixture.js'
const paper = '#122837',
  melon = '#ff865a',
  sand = '#fbd490',
  foam = '#7de5c4',
  white = '#fff9e7'
const doc = (o = {}) => createDocument(312, 192, paper, o)
const rect = (d, name, x, y, width, height, color) => act(d, { op: 'rect', name, x, y, width, height, color })
const oval = (d, name, x, y, width, height, color) =>
  act(d, { op: 'ellipse', name, x, y, width, height, color })
const word = (d, text, o = {}) =>
  act(d, {
    op: 'text',
    x: 24,
    y: 66,
    text,
    size: 32,
    font: 'ArialMT',
    color: white,
    name: 'TypeTarget',
    ...o,
  })
const probe = (d) => rect(d, 'Probe', 8, 8, 11, 7, foam)
const ramp = {
  angle: 20,
  method: 'classic',
  stops: [{ color: sand }, { color: melon, offset: 0.5 }, { color: '#98375a' }],
}
function paint(d) {
  const base = rect(d, 'Surface', 31, 42, 169, 116, '#23857c')
  const id = oval(d, 'Highlight', 112, 24, 148, 148, sand)
  act(d, { op: 'set', id, opacity: 0.74, blendMode: 'screen' })
  return [base, id]
}
function layerCase() {
  const d = doc({ resolution: 144 })
  const ids = paint(d)
  const id = act(d, { op: 'group', ids, name: 'Field notes' })
  act(d, { op: 'layerOptions', ids, link: 'link', label: 'green' })
  act(d, { op: 'mask', id, x: 15, y: 12, width: 212, height: 133 })
  const clip = rect(d, 'Clipped', 29, 60, 230, 14, melon)
  act(d, { op: 'set', id: clip, clipping: true })
  const hidden = rect(d, 'Hidden', 40, 60, 150, 60, white)
  act(d, { op: 'set', id: hidden, visible: false })
  return d
}
function textCase() {
  const d = doc()
  word(d, 'EDIT ME', { size: 44, spans: [{ start: 0, end: 4, color: foam, bold: true }] })
  word(d, 'Local type\\nA second line', {
    name: 'Paragraph',
    x: 27,
    y: 113,
    size: 16,
    shape: 'box',
    boxWidth: 250,
    boxHeight: 52,
    tracking: 45,
  })
  return d
}
function pathText() {
  const d = doc({ psb: true })
  word(d, 'Arc in motion', {
    size: 22,
    y: 83,
    path: { points: [0, 0, 40, -46, 76, -41, 121, 0, 121, 0, 169, 33, 210, 33, 250, 2] },
  })
  word(d, 'BOOK', { name: 'Warp', x: 175, y: 149, size: 22, warp: 'arc', bend: 24, color: melon })
  return d
}
function geometry() {
  const d = doc()
  const id = act(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 28,
    y: 32,
    width: 252,
    height: 120,
    radius: [16, 16, 54, 16],
    strokeWidth: 3,
    strokeColor: white,
    dashes: [13, 6],
    gradient: ramp,
    name: 'ID badge',
  })
  act(d, {
    op: 'editShape',
    id,
    append: true,
    operation: 'subtract',
    kind: 'ellipse',
    x: 52,
    y: 79,
    width: 26,
    height: 26,
  })
  act(d, { op: 'path', action: 'save', id, name: 'Cut' })
  act(d, { op: 'path', action: 'clip', index: 0, flatness: 1.25 })
  return d
}
function masks() {
  const d = doc()
  const [id] = paint(d)
  act(d, { op: 'mask', id, x: 36, y: 50, width: 140, height: 104 })
  act(d, {
    op: 'vectorMask',
    id,
    kind: 'ellipse',
    x: 40,
    y: 15,
    width: 135,
    height: 150,
    density: 0.83,
    feather: 1.5,
  })
  act(d, { op: 'channel', action: 'add', name: 'Alpha proof', value: 142 })
  return d
}
function fills() {
  const d = doc()
  act(d, { op: 'gradientLayer', gradient: ramp, line: [0, 20, 278, 167], name: 'Sunset' })
  rect(d, 'Tile', 7, 5, 11, 16, paper)
  act(d, { op: 'pattern', action: 'define', name: 'Inset', selection: { x: 0, y: 0, width: 25, height: 26 } })
  act(d, {
    op: 'patternLayer',
    name: 'Pattern',
    angle: 29,
    scale: 1.75,
    x: 5,
    y: 2,
    linked: true,
    selection: { x: 96, y: 24, width: 210, height: 161 },
  })
  return d
}
function effects(options) {
  const d = doc(options)
  const id = oval(d, 'StyleTarget', 92, 30, 124, 124, melon)
  for (const op of [
    { kind: 'dropShadow', size: 11, opacity: 0.62, distance: 12 },
    { kind: 'stroke', color: sand, size: 3, position: 'outside' },
    { kind: 'innerShadow', size: 10, distance: 6 },
  ]) {
    act(d, { op: 'effect', id, ...op })
  }
  return d
}
function tone() {
  const d = doc()
  paint(d)
  act(d, {
    op: 'adjustment',
    kind: 'levels',
    settings: { 'rgb.shadowInput': 12, 'green.midtoneInput': 1.18 },
    name: 'Levels',
  })
  act(d, {
    op: 'adjustment',
    kind: 'curves',
    curves: {
      blue: [
        [0, 18],
        [128, 147],
        [255, 247],
      ],
    },
    name: 'Curve',
  })
  act(d, { op: 'adjustment', kind: 'hue/saturation', settings: { 'master.saturation': -18 }, name: 'Chroma' })
  return d
}
function smart() {
  const inner = createDocument(106, 99, '#286871', { psb: true })
  oval(inner, 'Glow', 11, 7, 58, 58, melon)
  word(inner, 'ART', { name: 'Embedded label', size: 20, x: 34, y: 71 })
  const d = doc()
  const id = act(d, {
    op: 'placeSmart',
    name: 'Placed',
    data: saveDocument(inner),
    canvas: renderDocument(inner),
    filename: 'Label.psb',
    x: 25,
    y: 40,
  })
  const id2 = act(d, { op: 'duplicate', id })
  act(d, { op: 'smartTransform', id: id2, quad: [153, 38, 273, 25, 288, 153, 151, 141] })
  act(d, { op: 'smartFilter', id: id2, kind: 'gaussian blur', params: { radius: 1.6 } })
  act(d, { op: 'set', id: id2, name: 'SmartTarget' })
  return d
}
function comps() {
  const d = doc(),
    [id] = paint(d)
  act(d, { op: 'comp', action: 'add', name: 'Landscape' })
  act(d, { op: 'move', id, x: 89, y: 30 })
  act(d, { op: 'set', id, opacity: 0.55 })
  act(d, { op: 'comp', action: 'add', name: 'Alternate' })
  act(d, { op: 'guide', action: 'add', direction: 'vertical', location: 152 })
  act(d, { op: 'slice', action: 'fromGuides', baseName: 'Field' })
  return d
}
function boards() {
  const d = doc({ psb: true })
  paint(d)
  probe(d)
  const id = act(d, {
    op: 'artboard',
    action: 'fromLayers',
    ids: d.layers.map((l) => l.id),
    x: 0,
    y: 0,
    width: d.width,
    height: d.height,
    name: 'Wide',
    background: paper,
  })
  act(d, { op: 'guide', action: 'layout', columns: 4, rows: 2, margins: [10, 12, 10, 12], boardId: id })
  act(d, {
    op: 'artboard',
    action: 'variants',
    id,
    contentFit: 'contain',
    gap: 24,
    columns: 2,
    sizes: [{ width: 170, height: 216, name: 'Tall' }],
  })
  const other = flatten(d.layers)
    .filter((l) => l.name === 'Probe')
    .at(1)
  if (other) act(d, { op: 'set', id: other.id, name: 'Twin' })
  return d
}
function frames() {
  const d = doc()
  const id = oval(d, 'Orbit', 31, 47, 92, 92, melon)
  probe(d)
  act(d, { op: 'frame', action: 'create', delay: 0.1, repeats: 0 })
  act(d, { op: 'frame', action: 'duplicate', delay: 0.3 })
  act(d, { op: 'transform', ids: [id], matrix: [1, 0, 0, 1, 142, 0] })
  act(d, { op: 'set', id, opacity: 0.42 })
  act(d, { op: 'frame', action: 'tween', index: 0, count: 3 })
  return d
}
function video() {
  const d = doc({ psb: true })
  const id = rect(d, 'Moving layer', 20, 60, 69, 74, melon)
  probe(d)
  act(d, { op: 'timeline', action: 'create', fps: 24, duration: 1 })
  act(d, { op: 'timeline', action: 'key', kind: 'position', id })
  act(d, { op: 'timeline', action: 'key', kind: 'position', id, time: 1, x: 214, y: 60 })
  act(d, { op: 'timeline', action: 'key', kind: 'opacity', id })
  act(d, { op: 'timeline', action: 'key', kind: 'opacity', id, time: 1, value: 0.2 })
  act(d, { op: 'timeline', action: 'seek', time: 0.5 })
  return d
}
function color() {
  const d = doc({ depth: 16, psb: true, resolution: 300 })
  paint(d)
  act(d, { op: 'colorProfile', action: 'assign', profile: 'display-p3' })
  act(d, {
    op: 'gradientLayer',
    gradient: ramp,
    line: [0, 0, 280, 169],
    name: '16 bit ramp',
    selection: { x: 66, y: 28, width: 142, height: 92 },
  })
  return d
}
function gray() {
  const d = doc({ depth: 16, mode: 'Grayscale' })
  paint(d)
  act(d, {
    op: 'component',
    action: 'fill',
    index: 0,
    id: 1,
    value: 145,
    selection: { x: 7, y: 60, width: 70, height: 130 },
  })
  return d
}
function process(mode, depth, psb) {
  const d = inkChanges(verifySavedCard(inkCard(mode, depth, psb, 176, 128)))
  if (mode === 'CMYK')
    act(d, { op: 'adjustment', kind: 'channel mixer', settings: { 'cyan.black': 15, 'black.black': 90 } })
  return d
}
function verifySavedCard(d) {
  return verifySaved(d, saveDocument(d))
}
function brush() {
  const d = doc()
  const id = act(d, { op: 'layer', name: 'Pigment' })
  act(d, {
    op: 'stroke',
    id,
    points: [
      [33, 118],
      [88, 52],
      [149, 100],
      [195, 67],
      [277, 127],
    ],
    color: '#fa7877',
    size: 29,
    opacity: 0.72,
  })
  act(d, { op: 'mask', id, x: 51, y: 15, width: 228, height: 150 })
  act(d, { op: 'set', id, opacity: 0.82 })
  return d
}
function plateCard(mode) {
  const d = doc({ resolution: 144 })
  paint(d)
  act(d, { op: 'rect', x: 292, y: 0, width: 20, height: 6, color: white })
  act(d, {
    op: 'convertMode',
    mode,
    flatten: true,
    ...(mode === 'Indexed'
      ? { paletteMethod: 'adaptive', colors: 32 }
      : mode === 'Bitmap'
        ? { dithering: 'threshold' }
        : {}),
  })
  return d
}
function infoCard() {
  const d = doc()
  paint(d)
  word(d, 'Edition 3', { size: 24, name: 'Headline' })
  act(d, {
    op: 'metadata',
    fields: {
      title: 'PhotoSuper proof',
      authors: ['Studio'],
      description: 'Control · 校样',
      keywords: ['print', 'edition'],
      rights: 'PhotoSuper sample',
      rating: 4,
    },
    localized: { title: { 'zh-CN': '印刷校样' } },
  })
  return d
}
function notesCard() {
  const d = doc()
  paint(d)
  for (const action of [
    {
      op: 'note',
      action: 'add',
      x: 88,
      y: 52,
      text: 'Check highlight · 高光',
      author: 'Studio',
      color: '#FAD656',
    },
    { op: 'sampler', action: 'add', x: 84.5, y: 86.5 },
    { op: 'sampler', action: 'add', x: 152.5, y: 75.5 },
    {
      op: 'count',
      action: 'newGroup',
      name: 'Control',
      points: [
        { x: 38, y: 52 },
        { x: 145, y: 44 },
        { x: 124.25, y: 132.5 },
      ],
    },
    { op: 'measurement', action: 'scale', scale: { pixels: 25, length: 10, units: 'mm' } },
    {
      op: 'measurement',
      action: 'ruler',
      points: [
        { x: 32, y: 112 },
        { x: 107, y: 112 },
      ],
    },
    { op: 'measurement', action: 'record', kind: 'ruler', label: 'Control' },
  ])
    act(d, action)
  return d
}
async function cameraCard() {
  const source = { filename: 'chart.dng', bytes: rawFixture() }
  const settings = { embedOriginal: true, exposure: 0.4, depth: 16 }
  const frame = await decodeCamera(source.bytes, settings)
  const d = developedDocument(developFrame(frame, settings), settings, source)
  act(d, { op: 'set', id: d.layers[0].id, name: 'SmartTarget' })
  return d
}
async function placedCard() {
  const first = doc({ resolution: 144 }),
    second = doc({ resolution: 144 })
  word(first, 'Page 1', { size: 32, name: 'Title' })
  paint(second)
  word(second, 'Page 2', { size: 32, name: 'Title' })
  const b = pdfBook([{ doc: first }, { doc: second }], { marks: true, bleed: 4 }).bytes
  const d = doc()
  const page = await placePdf(b, 'Pages.pdf', { page: 2, box: 'trim', resolution: 96 })
  act(d, { ...page, op: 'placeSmart', name: 'SmartTarget', x: 53, y: 34 })
  return d
}
function pencilCard() {
  const d = doc()
  act(d, { op: 'gradientLayer', gradient: ramp, line: [17, 12, 289, 173], name: 'Peach' })
  paint(d)
  const red = Array.from({ length: 256 }, (_, i) => Math.round(i + 22 * Math.sin((Math.PI * i) / 255)))
  const blue = Array.from({ length: 256 }, (_, i) => Math.round(i - 16 * Math.sin((2 * Math.PI * i) / 255)))
  act(d, { op: 'adjustment', kind: 'curves', maps: { red, blue }, name: 'PencilTarget' })
  return d
}
function shadowCard() {
  const d = effects({ psb: true })
  const id = d.layers.find((l) => l.name === 'StyleTarget').id
  act(d, {
    op: 'effect',
    id,
    kind: 'dropShadow',
    index: 1,
    opacity: 0.45,
    size: 21,
    distance: 28,
    color: '#783bf8',
  })
  act(d, { op: 'effect', id, kind: 'dropShadow', index: 0, moveTo: 1 })
  act(d, { op: 'effect', id, kind: 'stroke', index: 1, position: 'inside', size: 6, color: '#3abebc' })
  return d
}
function sectionCard(alpha) {
  const d = createDocument(312, 192, alpha ? null : paper, {
    depth: alpha ? 8 : 16,
    psb: !alpha,
    resolution: 144,
  })
  const id = rect(d, 'Field', 20, 20, 265, 154, '#246e78')
  if (alpha) act(d, { op: 'set', id, opacity: 0.53 })
  oval(d, 'Moon', 61, 31, 126, 126, sand)
  return d
}
async function patchCard(bytes, alpha) {
  const index = await largeIndex(byteSource(bytes))
  const win = await readWindow(index, { region: { x: 116, y: 58, width: 126, height: 79 } })
  const work = openDocument(win.bytes)
  const id = rect(work, 'PatchTarget', 12, 15, 104, 48, melon)
  if (alpha) act(work, { op: 'set', id, opacity: 0.43 })
  rect(work, 'Highlight', 26, 23, 44, 7, white)
  const change = await returnWindow(index, win, work, {
    wrap: alpha,
    name: alpha ? 'MaskedInset' : 'SmartTarget',
  })
  if (change.wrapped !== alpha || change.kind !== 'smart') throw Error('Missing native patch')
  return change.output.read(0, change.output.size)
}
function stitch(focus = false) {
  const d = focus ? focusFixture(true) : alignFixture(true)
  const ids = d.layers.map((l) => l.id)
  if (!focus) act(d, { op: 'autoAlign', ids, reference: ids[0], projection: 'reposition', extent: 'bounds' })
  act(d, { op: 'autoBlend', method: focus ? 'focus' : 'panorama', ids, reference: ids[0] })
  return d
}
function lookupCard(format) {
  const d = lutDocument(format)
  act(d, { op: 'set', id: d.layers.at(-1).id, name: 'LookupTarget' })
  return d
}
// Uniform strips isolate blend thresholds from colour transforms. Keep the
// first rows clear of the small Probe and ReturnStripe marks.
function dissolveField() {
  const d = createDocument(4096, 96, '#000000')
  for (const [i, value] of [128, 127, 64, 192, 32, 224, 16, 240, 1, 254, 85, 128].entries()) {
    const id = rect(d, 'Field ' + i, 0, i * 8, d.width, 8, '#ffffff')
    act(d, { op: 'set', id, blendMode: 'dissolve', opacity: value / 255 })
  }
  return d
}
function noiseGradient(depth) {
  const range = { min: Array(4).fill(0.25), max: Array(4).fill(0.75) }
  const variants = [
    {},
    { roughness: 0 },
    { roughness: 1 / 4096 },
    { roughness: 0.125 },
    { roughness: 1 },
    { randomSeed: 0 },
    { randomSeed: 9052370 },
    { randomSeed: -1 },
    range,
    { ...range, restrictColors: true },
    { addTransparency: true },
    { colorModel: 'hsb' },
    { colorModel: 'lab' },
    {},
    {},
  ]
  const d = createDocument(256, 8 * variants.length, '#000000', { depth })
  for (const [i, v] of variants.entries()) {
    const id = act(d, {
      op: 'gradientLayer',
      name: 'Noise ' + i,
      gradient: {
        name: 'Control ' + i,
        angle: 0,
        method: 'classic',
        align: false,
        dither: i === 13,
        noise: { randomSeed: 9052369, roughness: 0.5, ...v },
      },
    })
    act(d, { op: 'mask', id, x: 0, y: i * 8, width: d.width, height: 8 })
  }
  return d
}
export const designs = [
  ['layers', layerCase],
  ['type', textCase],
  ['path-type', pathText],
  ['vector', geometry],
  ['masks', masks],
  ['pattern', fills],
  ['effects', effects],
  ['adjustments', tone],
  ['embedded', smart],
  ['comps', comps],
  ['artboards', boards],
  ['frames', frames],
  ['timeline', video],
  ['profile', color],
  ['gray', gray],
  ['cmyk', () => process('CMYK', 8, false)],
  ['cmyk-16', () => process('CMYK', 16, true)],
  ['lab', () => process('Lab', 16, false)],
  ['hdr', () => hdrCard(true)],
  ['brush', brush],
  ['tiff-text', textCase, { byteOrder: 'big', compression: 'zip' }],
  ['tiff-smart', smart, { byteOrder: 'little', compression: 'lzw' }],
  ['tiff-cmyk', () => process('CMYK', 8, false), { byteOrder: 'little', layout: 'planar' }],
  ['tiff-gray', gray, { byteOrder: 'big', layout: 'planar' }],
  ['tiff-hdr', () => hdrCard(false), { byteOrder: 'little' }],
  ['metadata', infoCard],
  ['analysis', notesCard],
  ['camera-original', cameraCard],
  ['placed-pdf', placedCard],
  ['pencil', pencilCard, 'swap'],
  ['multi-style', shadowCard, 'swap'],
  ['region-16', () => sectionCard(false), 'patch'],
  ['region-alpha', () => sectionCard(true), 'wrap'],
  ['pdf-text', textCase, 'pdf'],
  ['pdf-gray', gray, 'pdf'],
  ['pdf-smart', smart, 'pdf'],
  ['pdf-cmyk', () => process('CMYK', 8, false), 'pdf'],
  ...['Bitmap', 'Indexed', 'Duotone', 'Multichannel'].map((mode) => [
    'print-' + mode.toLowerCase(),
    () => plateCard(mode),
    null,
  ]),
  ['panorama', () => stitch()],
  ['focus-stack', () => stitch(true)],
  ['stack-stats', () => statisticalFixture('median', 16)],
  ['hdr-merge', () => hdrScene()],
  ['exr-parts', () => lightDocument()],
  ['lookup-grid', () => lookupCard('cube')],
  ['lookup-link', () => lookupCard('icc')],
  ['hue-ranges', hueCard],
  ['map-stops', mapCard],
  ['dissolve-field', dissolveField],
  ['noise-gradient', () => noiseGradient(8)],
  ['noise-gradient-16', () => noiseGradient(16)],
]
export async function generate(name, create, tiff) {
  const d = await create()
  if (tiff === null) {
    const bytes = saveDocument(d)
    return { name: name + '.psd', doc: verifySaved(d, bytes), bytes }
  }
  if (!flatten(d.layers).some((l) => l.name === 'Probe')) probe(d)
  // Start a second, genuinely source-preserving edit, as in a real handoff.
  const original = verifySavedCard(d)
  const l = flatten(original.layers).find((l) => l.name === 'Probe')
  act(original, { op: 'set', id: l.id, opacity: 0.83 })
  if (tiff === 'swap' || tiff === 'patch' || tiff === 'wrap') {
    const src = saveDocument(original)
    let bytes
    if (tiff === 'swap') {
      const { output } = await flipLarge(await largeIndex(byteSource(src)))
      bytes = await output.read(0, output.size)
    } else bytes = await patchCard(src, tiff === 'wrap')
    const doc = openDocument(bytes)
    return { name: name + (doc.psb ? '.psb' : '.psd'), doc, bytes }
  }
  if (tiff === 'pdf') {
    const { bytes, reopened } = checkedPdf(original)
    return { name: name + '.pdf', doc: reopened, bytes }
  }
  if (tiff) {
    const { bytes, reopened } = checkedTiff(original, tiff)
    return { name: name + '.tif', doc: reopened, bytes }
  }
  const bytes = saveDocument(original)
  const reopened = verifySaved(original, bytes)
  return { name: name + (d.psb ? '.psb' : '.psd'), doc: reopened, bytes }
}
