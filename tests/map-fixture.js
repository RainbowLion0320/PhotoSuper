import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chartDoc } from './lut-fixture.js'
import { createDocument, applyOperation, openDocument, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mapRamp } from '../core/gradient-map.js'
import { scanPSD } from '../core/preserve.js'
const kind = 'gradient map'
export const sunset = {
  name: 'Palette · 晚霞',
  method: 'perceptual',
  smoothness: 0.74,
  dither: true,
  reverse: true,
  stops: [
    { color: '#142b46', offset: 0, midpoint: 0.4 },
    { color: '#ad5084', offset: 0.31, midpoint: 0.57 },
    { color: '#ff7e52', offset: 0.6 },
    { color: '#fff4ca', offset: 1 },
  ],
  opacityStops: [
    { offset: 0, opacity: 1 },
    { offset: 0.56, opacity: 0.6, midpoint: 0.36 },
    { offset: 1, opacity: 1 },
  ],
}
export const noiseMap = {
  name: 'Strata',
  method: 'classic',
  noise: {
    randomSeed: -10031,
    colorModel: 'lab',
    roughness: 0.625,
    addTransparency: true,
    restrictColors: true,
    min: [0.12, 0.38, 0.32, 0.08],
    max: [0.84, 0.76, 0.69, 0.74],
  },
}
export function mapCard() {
  const d = chartDoc()
  applyOperation(d, { op: 'adjustment', name: 'GradientTarget', kind, gradient: sunset })
  return d
}
export function withExtra() {
  const bytes = saveDocument(mapCard())
  const t = scanPSD(bytes).records[1].blocks.find((t) => t.key === 'grdm')
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = t.data + 12 + v.getUint32(t.data + 8) * 2 + 2
  // Marker words in the first and last color stops follow their original
  // records when the length of the intervening stop table changes.
  for (const i of [0, 3]) {
    v.setUint16(at + 20 * i + 10, 0x1812 + i)
    v.setUint16(at + 20 * i + 16, 0x4869 + i)
    v.setUint16(at + 20 * i + 18, 0x6a7b + i)
  }
  v.setUint32(t.data + t.length - 4, 0x41624364)
  return bytes
}
export function addMapStop(d, l) {
  const g = mapRamp(l.adjustment)
  g.stops.push({ offset: 0.49, midpoint: 0.41, color: '#14f881' })
  g.opacityStops.push({ offset: 0.42, midpoint: 0.37, opacity: 0.2 })
  g.reverse = !g.reverse
  applyOperation(d, { op: 'editAdjustment', id: l.id, kind, gradient: g })
}
export function mapFixtures(folder, roots = []) {
  mkdirSync(folder, { recursive: true })
  const output = (f, bytes) => writeFileSync(join(folder, 'map-' + f), bytes)
  const bytes = withExtra(),
    d = openDocument(bytes)
  output('extra.psd', bytes)
  addMapStop(d, d.layers[1])
  function save(name, doc) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    output(name, bytes)
  }
  save('extra-edit.psd', d)
  for (const mode of ['RGB', 'Lab', 'CMYK', 'Grayscale'])
    for (const depth of ['RGB', 'Grayscale'].includes(mode) ? [8, 16, 32] : [8, 16]) {
      const doc = createDocument(24, 12, '#be523c', { mode, depth, psb: depth === 16 })
      applyOperation(doc, { op: 'adjustment', kind, gradient: sunset })
      applyOperation(doc, { op: 'adjustment', kind, gradient: noiseMap })
      save(mode + depth + (doc.psb ? '.psb' : '.psd'), doc)
    }
  const corpus = []
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (f.name.startsWith('.')) continue
      const file = join(dir, f.name)
      if (f.isDirectory()) {
        walk(file)
        continue
      }
      if (!f.isFile() || !/\.(psd|psb)$/i.test(file)) continue
      const src = readFileSync(file)
      if (!src.includes('8BIMgrdm')) continue
      const d = openDocument(src)
      const maps = flatten(d.layers).filter((l) => l.adjustment?.type === kind)
      if (!maps.length) continue
      for (const l of maps) addMapStop(d, l)
      const name = 'source-' + corpus.length + '.psd'
      save(name, d)
      corpus.push({ file, target: 'map-' + name, count: maps.length })
    }
  }
  roots.forEach(walk)
  if (roots.length) output('corpus.json', JSON.stringify(corpus))
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href)
  mapFixtures(process.argv[2] || 'output/playwright', process.argv.slice(3))
