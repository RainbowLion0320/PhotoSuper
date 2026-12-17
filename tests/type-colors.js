// Unit coverage ramp on a live text layer separates blending from font rendering.
import '../cli/engine.js'
import { mkdirSync, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  surface,
} from '../core/document.js'
import { profileOf } from '../core/color-profile.js'
import { verifySaved } from '../core/audit.js'
const arc = [0, 0, 40, -46, 76, -41, 121, 0, 121, 0, 169, 33, 210, 33, 250, 2]
const arcO = {
  op: 'text',
  x: 56,
  y: 130,
  text: 'Arc in motion',
  size: 22,
  font: 'ArialMT',
  color: '#fff9e7',
  name: 'PathTag',
}
export function textRamp(opt) {
  const {
    kind = 'path',
    bottom = 1,
    opacity = 1,
    fill = 1,
    mode = 'normal',
    aa = 'smooth',
    color = '#ff0080',
    profile = false,
    depth = 8,
    mask = false,
  } = opt
  const d = create(256, 256, '#000000', { depth, mode: opt.gray ? 'Grayscale' : 'RGB' }),
    bottomL = d.layers[0]
  // Exercise a legacy local-only TySh alongside modern documents.
  if (kind === 'local') d.localTextOnly = true
  const bg = bottomL.canvas.getContext('2d')
  const pixels = bg.createImageData(256, 256)
  for (let t = 0; t < 65536; t++) pixels.data.set([t >> 8, t >> 8, t >> 8, 255], t * 4)
  bg.putImageData(pixels, 0, 0)
  bottomL.opacity = bottom
  if (profile) {
    d.profile = profileOf(profile)
    d.profileChanged = true
  }
  if (kind === 'global' || kind === 'warp2') {
    let hidden = edit(d, { ...arcO, path: { points: arc } })
    edit(d, { op: 'set', id: hidden, visible: false })
  }
  let id = edit(d, {
    ...arcO,
    antiAlias: aa,
    color,
    ...(kind === 'path' ? { path: { points: arc } } : kind === 'warp2' ? { warp: 'arc', bend: 24 } : {}),
  })
  const l = d.layers.at(-1)
  l.left = 0
  l.top = 0
  l.right = 256
  l.bottom = 256
  l.opacity = opacity
  l.fillOpacity = fill
  l.blendMode = mode
  l.canvas = surface(256, 256)
  const ctx = l.canvas.getContext('2d')
  const im = ctx.createImageData(256, 256)
  const colorArr = color
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16))
  for (let j = 0; j < 65536; j++) im.data.set([...colorArr, j & 255], j * 4)
  ctx.putImageData(im, 0, 0)
  if (mask) edit(d, { op: 'mask', id, x: 0, y: 0, width: 256, height: 200 })
  return d
}
const letter = [
  {},
  { kind: 'global' },
  { kind: 'local' },
  { kind: 'warp2' },
  { aa: 'none' },
  { aa: 'sharp' },
  { aa: 'crisp' },
  { opacity: 128 / 255 },
  { fill: 128 / 255 },
  { mode: 'multiply' },
  { bottom: 0.5 },
  { profile: 'srgb' },
  { depth: 16 },
  { mask: true },
  { mode: 'screen' },
  { depth: 32 },
  { color: '#4040c0' },
  { color: '#fff9e7' },
]

const other = [
  'display-p3',
  'adobe-rgb',
  'prophoto-rgb',
  'rec2020',
  'rec709',
  'dci-p3',
  'linear-srgb',
  'wide-gamut',
]
  .map((profile) => ({ profile }))
  .concat([
    { gray: true, color: '#ffffff' },
    { gray: true, color: '#ffffff', profile: 'sgray' },
    { gray: true, depth: 16, color: '#ffffff' },
    { kind: 'local', profile: 'srgb' },
    { bottom: 0 },
    { opacity: 0.5, fill: 0.5 },
    { mode: 'difference' },
    { mode: 'overlay' },
    { mode: 'linear burn' },
    { mode: 'darken' },
    { mode: 'color burn' },
  ])
const aliases = ['platform', 'platformLCD', 'none', 'smooth', 'strong'].flatMap((aa) => [
  { aa },
  { aa, kind: 'global' },
])
export const colorCases = [...letter, ...other, ...aliases]
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2]
  mkdirSync(root)
  const input = join(root, 'input')
  mkdirSync(input)
  const cases = []
  for (let [i, opt] of colorCases.entries()) {
    const doc = textRamp(opt),
      file = 'type-' + i + '.psd'
    const bytes = save(doc)
    verifySaved(doc, bytes)
    write(join(input, file), bytes)
    cases.push({ file, ...opt })
  }
  write(join(input, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
  console.log(cases.length, 'type blends')
}
