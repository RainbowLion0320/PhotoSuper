import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { createDocument, applyOperation, saveDocument, openDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { bakeGrade } from '../core/lut-grade.js'
import { writeLookup, lookupOutputs } from '../core/lut-write.js'
import { lookupChart } from '../core/lut-preview.js'
import { imageDocument } from '../core/document.js'

export const asymmetric = {
  title: '通道阶梯',
  apply(out, r, g, b) {
    out[0] = 0.125 + g * 0.75
    out[1] = 0.25 + r * 0.5
    out[2] = 0.875 - b * 0.75
  },
}
export const logDecision = `<ColorCorrectionCollection xmlns="urn:ASC:CDL:v1.2">
<ColorCorrection id="soft"><SOPNode><Slope>0.8 0.7 0.9</Slope><Offset>0.08 0.12 0.05</Offset><Power>1 1 1</Power></SOPNode><SatNode><Saturation>1.2</Saturation></SatNode></ColorCorrection>
<ColorCorrection id="full"><SOPNode><Slope>1.25 1.05 1.05</Slope><Offset>-.1 -.05 0</Offset><Power>1.3 1 1</Power></SOPNode><SatNode><Saturation>1</Saturation></SatNode></ColorCorrection>
</ColorCorrectionCollection>`
export const encoded = (text) => new TextEncoder().encode(text)
export function chartDoc() {
  const chart = lookupChart(
    {
      mode: 'RGB',
      apply(out, r, g, b) {
        out[0] = r
        out[1] = g
        out[2] = b
      },
    },
    320,
    192,
  )
  return imageDocument(chart, '色阶与色带')
}
export function lutDocument(format = 'cube', settings = {}) {
  const doc = chartDoc()
  const { bytes } = writeLookup(asymmetric, { format, grid: 9 })
  applyOperation(doc, {
    op: 'adjustment',
    kind: 'color lookup',
    name: '红绿交叉 · 蓝反转',
    settings: { dither: false, ...settings },
    lookup: { bytes, name: 'channels.' + format },
  })
  return doc
}
function checked(doc) {
  const bytes = saveDocument(doc)
  verifySaved(doc, bytes)
  return bytes
}
export function lookupFixtures(dir) {
  mkdirSync(dir, { recursive: true })
  const write = (name, bytes) => writeFileSync(join(dir, 'lut-' + name), bytes)
  write('chart.psd', checked(chartDoc()))
  write('entries.ccc', encoded(logDecision))
  for (const format of lookupOutputs) {
    const doc = lutDocument(format)
    write('channels.' + format, writeLookup(asymmetric, { format, grid: 9 }).bytes)
    const saved = checked(doc)
    write(format + '.psd', saved)
    const again = openDocument(saved)
    applyOperation(again, {
      op: 'editAdjustment',
      id: again.layers.at(-1).id,
      kind: 'color lookup',
      settings: { dither: true },
    })
    write(format + '-edit.psd', checked(again))
  }
  for (const mode of ['RGB', 'Lab', 'CMYK', 'Grayscale'])
    for (const depth of [8, 16]) {
      const original = createDocument(23, 17, '#92271e', { mode, depth })
      const doc = openDocument(checked(original))
      applyOperation(doc, { op: 'adjustment', kind: 'invert' })
      const { bytes } = bakeGrade(doc, { format: 'icc', grid: 17 })
      const entry = mode + depth
      write(entry + '.icc', bytes)
      applyOperation(original, {
        op: 'adjustment',
        kind: 'color lookup',
        lookup: { bytes, name: entry + '.icc' },
        settings: { dither: false },
      })
      write(entry + '.psd', checked(original))
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  lookupFixtures(process.argv[2] || 'output/playwright')
