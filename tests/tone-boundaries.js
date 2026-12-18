import '../cli/engine.js'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { adjustmentSeries } from './adjustment-series.js'
import { profileTags, profileOf, iccFile } from '../core/color-profile.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { toneRamp } from './tone-samples.js'
const series = (n) => Array.from({ length: n }, (_, i) => i + 1)
const levels = (a = 0, b = 255, g = 1, c = 0, d = 255) => ({
  op: 'adjustment',
  kind: 'levels',
  settings: {
    'rgb.shadowInput': a,
    'rgb.highlightInput': b,
    'rgb.midtoneInput': g,
    'rgb.shadowOutput': c,
    'rgb.highlightOutput': d,
  },
})
const curve = (a, b, c, d) => ({
  op: 'adjustment',
  kind: 'curves',
  points: [
    [a, c],
    [b, d],
  ],
})
export function* specs() {
  yield [
    'levels-mixed',
    [
      levels(48, 135, 1, 74, 141),
      levels(81, 255, 1, 99, 192),
      levels(0, 128),
      levels(0, 255, 2.12, 78, 171),
      levels(44, 214, 1.78),
      levels(12, 230, 1, 80, 195),
      levels(48, 135),
      levels(0, 255, 1, 74, 141),
      ...series(81).map((i) => levels(i, i + 75 + (i % 91), 1, i % 57, 154 + (i % 97))),
    ],
  ]
  yield ['levels-input', series(255).map((i) => levels(0, i))]
  yield ['levels-output', series(255).map((i) => levels(0, 255, 1, 0, i))]
  yield ['levels-power', series(99).flatMap((i) => [levels(0, 255, 1 + i / 100), levels(0, 255, 2 + i / 40)])]
  yield ['curves-input', series(255).map((i) => curve(0, i, 0, 255))]
  yield ['curves-offset', series(110).map((i) => curve(i, i + 13 + (i % 97), i % 61, 255 - i))]
  let seed = 99
  const rnd = (n) => {
    seed = (seed * 16807) % 2147483647
    return seed % n
  }
  const pick = (start, n) => start + rnd(n)
  for (let batch = 0; batch < 4; batch++) {
    let ops = series(200).map((_, i) => {
      const steps = 1 + rnd(13),
        width = 2 * (1 + rnd(Math.floor(100 / steps))),
        delta = 1 + 2 * rnd(Math.floor(100 / steps))
      const x = rnd(255 - width * steps),
        y = rnd(255 - delta * steps),
        u = y + delta * steps
      return curve(x, x + width * steps, i % 2 ? y : u, i % 2 ? u : y)
    })
    yield ['halves-' + batch, ops]
  }
  for (let batch = 0; batch < 2; batch++)
    yield [
      'splines-' + batch,
      series(230).map((_, i) => {
        let points = [
          [0, rnd(256)],
          [pick(30, 50), rnd(256)],
          [pick(120, 80), rnd(256)],
          [255, rnd(256)],
        ]
        if (batch === 1) points.splice(1, 1)
        return { op: 'adjustment', kind: 'curves', points }
      }),
    ]
}
export function* cards() {
  for (const [name, ops] of specs()) {
    const d = createDocument(256, ops.length, '#000000')
    const ctx = d.layers[0].canvas.getContext('2d')
    const b = ctx.createImageData(256, d.height)
    for (let i = 0; i < b.data.length / 4; i++) {
      let x = i % 256
      b.data.set([x, x, x, 255], 4 * i)
    }
    ctx.putImageData(b, 0, 0)
    for (const [y, op] of ops.entries()) {
      const id = applyOperation(d, op)
      applyOperation(d, { op: 'mask', id, x: 0, y, width: 256, height: 1 })
    }
    yield [{ file: name + '.psd', ops }, d]
  }
}

// The profile generator uses only the gray header already distributed
// with PhotoSuper. Sample a new curve, rename it and clear the profile ID.
export function customGray(density) {
  let src = profileOf('sgray').bytes,
    k = profileTags(src).get('kTRC'),
    index = k.byteOffset - src.byteOffset
  if (index + k.length !== src.length) throw Error('kTRC')
  let bytes = new Uint8Array(index + 524)
  bytes.set(src.subarray(0, index))
  bytes.fill(0, 84, 100)
  let v = new DataView(bytes.buffer)
  v.setUint32(0, bytes.length)
  v.setUint32(132 + 4 * 12 + 8, 524)
  v.setUint32(index, 0x63757276)
  v.setUint32(index + 8, 256)
  let text = profileTags(src).get('desc'),
    title = 'G' + density + '%'
  for (let i = 0; i < 4; i++) v.setUint16(text.byteOffset - src.byteOffset + 28 + 2 * i, title.charCodeAt(i))
  for (let i = 0; i < 256; i++)
    v.setUint16(
      index + 12 + i * 2,
      Math.max(i * 16, Math.round(65535 * (i / 255) ** -Math.log2((50 - density) / 100))),
    )
  return iccFile(bytes)
}

export const exposureStops = [
  [2.03, 0.0775, 1.52],
  [-0.04, 0.4144, 0.44],
  [1.25, 0, 1.52],
  [-1.82, 0.1203, 1],
  [-0.23, -0.0704, 1.34],
  [1.56, -0.021, 1.01],
  [0.45, -0.045, 1.12],
  [0.12, 0, 2.2],
  [-0.45, 0.0919, 1.02],
  [0.78, -0.02, 0.72],
  [-1.49, 0.2119, 0.56],
  [1.85, 0.01, 0.42],
  [3.73, 0, 0.99],
  [-6.5, 0, 2.91],
  [0, 0, 1.07],
  [0, 0, 2.3],
  [0, 0, 0.43],
  [0, 0.0002, 1.001],
].map(([exposure, offset, gamma]) => ({ exposure, offset, gamma }))

const gamma = [
  0.62, 0.8, 1.05, 1.1, 1.2, 1.25, 1.34, 1.4, 1.5, 1.52, 1.6, 1.7, 1.78, 1.8, 1.99, 2, 2.01, 2.12, 2.2, 2.4,
  2.5, 2.6, 2.8, 3, 3.1, 3.25, 3.5, 3.6, 3.8, 4, 4.2, 4.5, 5, 5.5, 6, 7, 8, 9, 9.99,
]
export const levelStops = gamma
  .map((g) => ({ 'rgb.midtoneInput': g }))
  .concat(
    [
      [0, 217, 1, 0, 255],
      [5, 207, 1, 0, 255],
      [48, 135, 1, 74, 141],
      [12, 230, 1, 80, 195],
      [81, 255, 1, 99, 192],
      [0, 255, 1, 78, 171],
      [44, 214, 1.78, 0, 255],
      [0, 255, 2.12, 78, 171],
    ].map(([a, b, g, c, d]) => ({
      'rgb.shadowInput': a,
      'rgb.highlightInput': b,
      'rgb.midtoneInput': g,
      'rgb.shadowOutput': c,
      'rgb.highlightOutput': d,
    })),
  )

function exposureCards(root) {
  const cases = []
  const path = join(root, 'input')
  mkdirSync(root)
  mkdirSync(path)
  for (let density of [20, 15, 25]) {
    const p = customGray(density)
    for (let depth of [8, 16]) {
      let d = toneRamp('Grayscale', depth)
      d.profile = p
      d.profileChanged = true
      let id
      for (let [j, settings] of exposureStops.entries()) {
        if (id == null) id = applyOperation(d, { op: 'adjustment', kind: 'exposure', settings })
        else applyOperation(d, { op: 'editAdjustment', kind: 'exposure', id, settings })
        const file = ['gray', density, depth, j].join('-') + '.psd'
        let bytes = saveDocument(d)
        if (depth === 16) bytes = photoshopCopy16(bytes).bytes
        const actual = verifySaved(d, bytes)
        if (actual.profile?.name !== p.name) throw Error(actual.profile?.name)
        writeFileSync(path + '/' + file, bytes)
        cases.push({ file, depth, density, settings })
      }
    }
  }
  writeFileSync(path + '/cases.json', JSON.stringify(cases))
}
function steps(root) {
  const dir = join(root, 'input')
  mkdirSync(root)
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of cards()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, kind] = process.argv.slice(2)
  if (kind === 'steps') steps(root)
  else if (kind === 'gray') exposureCards(root)
  else if (kind === 'levels') {
    const { series, finish } = adjustmentSeries(root, 'levels', 'levels')
    series('RGB', 16, levelStops)
    finish()
  } else if (kind === 'exposure') {
    const { series, finish } = adjustmentSeries(root, 'midtone', 'exposure')
    for (const mode of ['RGB', 'Grayscale']) for (const depth of [8, 16]) series(mode, depth, exposureStops)
    finish()
  } else throw Error('Expected steps, gray, levels or exposure')
}
