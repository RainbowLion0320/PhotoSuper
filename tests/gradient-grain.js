import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { shapePixels } from '../core/shape-paint.js'
function docRamp(mode, depth, index, dither) {
  const width = [4, 128, 128, 64, 180, 192, 59][index],
    height = [4, 12, 16, 16, 32, 24, 59][index]
  const d = createDocument(width, height, '#191919', { mode, depth })
  const colors = [
    ['#2402a0', '#ff0102', '#fffc00'],
    ['#000000', '#000000'],
    ['#ffffff', '#ffffff'],
    ['#010204', '#010204'],
    ['#ff0000', '#00ff00', '#0000ff'],
    ['#123492', '#fc6922'],
    ['#1e156a', '#b90299', '#43be7c'],
  ][index]
  const style = ['reflected', 'linear', 'linear', 'linear', 'linear', 'linear', 'reflected'][index]
  applyOperation(d, {
    op: 'gradientLayer',
    name: 'Light',
    gradient: {
      style,
      method: 'classic',
      angle: style === 'linear' ? 0 : 30,
      stops: colors.map((color) => ({ color })),
      dither,
      smoothness: index === 5 ? 0 : 1,
      align: true,
    },
  })
  return d
}
export function* floatRamps() {
  for (const mode of ['RGB', 'Grayscale'])
    for (const depth of [32, 16, 8])
      for (const dither of [false, true])
        for (let i = 0; i < 7; i++) {
          const file = [mode.toLowerCase(), depth, dither ? 'd' : 'plain', i].join('-') + '.psd'
          yield [{ file, mode, depth, dither, i }, docRamp(mode, depth, i, dither)]
        }
}

function coverage(depth, dither, i) {
  const doc = createDocument(256, 32, null, { depth })
  const color = i < 2 ? ['#000000', '#000000'] : ['#138a87', '#ffdd55']
  const opacity = [
    [0, 1],
    [1, 0],
    [0.29, 0.93],
    [0.5, 0.5],
    [0.15, 0.15],
    [0.2, 0.8],
    [0.35, 1],
  ][i]
  const stops = color.map((color, k) => ({ color, opacity: opacity[k] }))
  applyOperation(doc, {
    op: 'gradientLayer',
    name: 'Coverage',
    gradient: {
      style: 'linear',
      method: 'classic',
      angle: 0,
      stops,
      dither,
      smoothness: i === 5 ? 0 : 1,
      align: true,
    },
  })
  return doc
}

function field(i) {
  const doc = createDocument(193, 95, '#191919', { depth: 32 })
  const style =
    i < 16
      ? 'linear'
      : ['linear', 'linear', 'reflected', 'radial', 'diamond', 'angle', 'linear', 'linear'][i - 16]
  const angle = i < 16 ? 0 : [90, 23, 45, 0, 0, 0, 180, -45][i - 16]
  applyOperation(doc, {
    op: 'gradientLayer',
    name: 'Field',
    gradient: {
      style,
      method: 'classic',
      angle,
      stops: [{ color: '#000000' }, { color: '#000000' }],
      dither: true,
      smoothness: 1,
      align: true,
    },
  })
  if (i < 16) {
    // Test imported seed values, regenerating the cache after the edit.
    const layer = doc.layers.at(-1)
    layer.vectorFill = { ...layer.vectorFill, noisePreSeed: i + 1 }
    Object.assign(layer, shapePixels(doc, layer))
  }
  return doc
}

export function* grainCards() {
  yield* floatRamps()
  for (const depth of [32, 16, 8])
    for (const dither of [false, true])
      for (let i = 0; i < 7; i++) {
        const file = ['alpha', depth, dither ? 'd' : 'plain', i].join('-') + '.psd'
        yield [{ file, mode: 'RGB', depth, dither, i }, coverage(depth, dither, i)]
      }
  for (let i = 0; i < 24; i++) {
    yield [{ file: 'field-' + i + '.psd', depth: 32, mode: 'RGB', dither: true, i }, field(i)]
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  if (process.argv.includes('--redraw')) {
    const output = join(process.argv[2], 'redraw')
    mkdirSync(output)
    const cases = JSON.parse(readFileSync(join(dir, 'cases.json'), 'utf8'))
    for (const { file } of cases) {
      if (!/^[a-z0-9-]+\.psd$/.test(file)) throw Error('Invalid fixture name')
      const bytes = readFileSync(join(process.argv[2], 'returned', file))
      const d = openDocument(bytes)
      assert.deepEqual(Buffer.from(saveDocument(d)), bytes)
      applyOperation(d, { op: 'rebuildComposite' })
      const rebuilt = saveDocument(d)
      verifySaved(d, rebuilt)
      writeFileSync(join(output, file), rebuilt, { flag: 'wx' })
    }
    process.exit(0)
  }
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of grainCards()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
