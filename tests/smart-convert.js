// Render selection controls for Photoshop's New Placed Layer command.
// Each output starts from the same saved, reopened, synthetic PSD.
import '../cli/engine.js'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  flatten,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { extractAsset } from '../core/linked-data.js'
import { inkCard } from './ink-fixture.js'

function synth(name) {
  const extra = name.match(/^(rgb|gray|cmyk|lab)(8|16|32)$/)
  const mode = extra ? { rgb: 'RGB', gray: 'Grayscale', cmyk: 'CMYK', lab: 'Lab' }[extra[1]] : 'RGB'
  const depth = extra ? Number(extra[2]) : 8
  const d = create(228, 164, '#dfdbce', { mode, depth, resolution: extra ? 300 : 72 })
  const make = (o) => edit(d, o)
  make({ op: 'rect', name: 'Palette', x: 9, y: 15, width: 37, height: 90, color: '#dd7d20' })
  const far = name === 'bleed' || name === 'off'
  let id = make({
    op: 'rect',
    name: 'Badge',
    x: far ? -22 : 47,
    y: name === 'off' ? -60 : 35,
    width: 72,
    height: 50,
    color: '#255446',
  })
  if (mode === 'CMYK' || mode === 'Lab')
    d.layers.at(-1).canvas = inkCard(mode, depth, false, 72, 50).layers[0].canvas
  let ids = [id]
  const op = (op, o) => make({ op, id, ...o })
  if (['mask', 'maskfx', 'feather', 'disabled', 'maskalpha', 'hidden-mask', 'external-mask'].includes(name)) {
    op(
      'mask',
      name === 'external-mask'
        ? { x: 17, y: 16, width: 143, height: 93 }
        : { x: 54, y: 41, width: 32, height: 27 },
    )
    if (name === 'feather') op('maskOptions', { feather: 4.5 })
    if (name === 'disabled') op('maskOptions', { disabled: true })
    if (name === 'maskalpha') op('maskOptions', { density: 0.55 })
    if (name === 'hidden-mask') op('set', { visible: false })
  }
  if (['shadow', 'maskfx', 'stroke', 'glow', 'multifx'].includes(name)) {
    if (name === 'stroke' || name === 'multifx')
      op('effect', { kind: 'stroke', size: 6, color: '#324ab2', position: 'outside' })
    if (name === 'glow' || name === 'multifx') op('effect', { kind: 'outerGlow', size: 8, opacity: 0.7 })
    if (['shadow', 'maskfx', 'multifx'].includes(name))
      op('effect', { kind: 'dropShadow', size: 7, distance: 11, opacity: 0.8 })
  }
  if (name === 'half') op('set', { opacity: 0.65, fillOpacity: 0.45, blendMode: 'multiply' })
  if (name === 'transparent') op('set', { opacity: 0 })
  if (name === 'hidden' || name === 's-hidden') op('set', { visible: false })
  if (name === 'clip') op('set', { clipping: true })
  if (name === 'text' || name === 'two' || name === 'grouptext') {
    id = make({
      op: 'text',
      text: 'FIELD',
      font: 'ArialMT',
      color: '#de59ab',
      x: 90,
      y: 75,
      size: 30,
      name: 'Headline',
    })
    if (name === 'two') ids.push(id)
    else if (name === 'grouptext') ids = [make({ op: 'group', ids: [ids[0], id], name: 'Card' })]
    else ids = [id]
  }
  if (['vector', 'shape-stroke'].includes(name))
    ids = [
      make({
        op: 'shape',
        kind: 'ellipse',
        x: 24,
        y: 59,
        width: 124,
        height: 68,
        color: '#452f82',
        ...(name === 'shape-stroke' ? { strokeWidth: 4, strokeColor: '#e4a300' } : {}),
      }),
    ]
  if (['group', 'groupmask', 'subhidden', 'some', 's-hidden', 'two-clipped', 'all-hidden'].includes(name)) {
    id = make({ op: 'ellipse', x: 74, y: -9, width: 63, height: 55, color: '#d0a0be', name: 'Disk' })
    if (name === 'subhidden' || name === 'all-hidden') op('set', { visible: false })
    if (name === 'all-hidden') make({ op: 'set', id: ids[0], visible: false })
    if (name === 'two-clipped') op('set', { clipping: true })
    ids.push(id)
    if (['group', 'groupmask', 'subhidden'].includes(name)) {
      id = make({ op: 'group', ids, name: 'Card' })
      ids = [id]
      if (name === 'groupmask') op('mask', { x: 54, y: 41, width: 32, height: 27 })
    }
  }
  if (['empty', 'padded'].includes(name)) {
    id = make({ op: 'layer', name: 'Blank' })
    if (name === 'padded')
      op('stroke', {
        points: [
          [72, 78],
          [117, 66],
        ],
        color: '#d344f0',
        size: 8,
      })
    ids = [id]
  }
  if (['levels', 'adjusted'].includes(name)) {
    id = make({ op: 'adjustment', kind: 'levels', settings: { 'rgb.midtoneInput': 2 } })
    ids = name === 'adjusted' ? [ids[0], id] : [id]
  }
  return { d, ids }
}
const cvNames =
  'plain mask maskfx feather disabled maskalpha hidden-mask external-mask shadow stroke glow multifx half transparent hidden clip text two grouptext vector shape-stroke group groupmask subhidden some s-hidden two-clipped all-hidden bleed off empty padded levels adjusted rgb16 rgb32 gray8 gray16 gray32 cmyk8 cmyk16 lab8 lab16'.split(
    ' ',
  )

export function controls(root) {
  mkdirSync(root)
  for (const dest of ['source', 'input', 'inner']) mkdirSync(join(root, dest))
  const list = []
  for (const name of cvNames) {
    const { d, ids } = synth(name)
    const src = save(d)
    const parent = open(src)
    const selected = parent.layers.slice(-ids.length)
    assert.deepEqual(
      selected.map((l) => l.id),
      ids,
      name,
    )
    const saveAs = (dest, data, ext = 'psd') =>
      writeFileSync(join(root, dest, name + '.' + ext), data, { flag: 'wx' })
    saveAs('source', src)
    edit(parent, { op: 'convertSmart', ids, bounds: 'layers' })
    const encoded = save(parent),
      result = verifySaved(parent, encoded)
    saveAs('input', encoded)
    const obj = result.layers.at(-1)
    const bytes = extractAsset(result, obj).data
    const child = open(bytes)
    assert.ok(child.psb, name)
    assert.deepEqual(
      flatten(child.layers).map((l) => l.type),
      flatten(selected).map((l) => l.type),
      name,
    )
    saveAs('inner', bytes, 'psb')
    list.push({
      name,
      count: ids.length,
      mode: child.mode,
      depth: child.depth,
      width: child.width,
      height: child.height,
      box: obj.placedLayer.transform,
    })
  }
  writeFileSync(join(root, 'cases.json'), JSON.stringify(list, null, 2) + '\n', { flag: 'wx' })
  console.log('Created', list.length, 'smart object controls')
}
if (!process.argv[2]) throw Error('Specify a new output directory')
controls(process.argv[2])
