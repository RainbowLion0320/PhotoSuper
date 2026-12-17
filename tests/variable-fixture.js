import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  openDocument,
  surface,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { variableTable } from '../core/variable-table.js'
import { variableBatch, dataMaterials } from '../core/variable-batch.js'

export const towns = [
  ['Porto', 'Porto', '41°09′ N     08°37′ W', 'port.png', true],
  ['Nara', 'Nara', '34°41′ N     135°50′ E', 'hill.png', false],
  ['Ushuaia', 'Ushuaia', '54°48′ S     68°18′ W', 'snow.png', true],
]
export function landscape(n) {
  const w = [460, 172, 334][n],
    h = [186, 276, 242][n]
  const c = surface(w, h),
    g = c.getContext('2d')
  const palette = [
    ['#ffb180', '#fa6248', '#135470', '#0a3047'],
    ['#d7e1b5', '#ffffe1', '#588773', '#123c3b'],
    ['#92adb9', '#fff1da', '#dedce2', '#163042'],
  ][n]
  g.fillStyle = palette[0]
  g.fillRect(0, 0, w, h)
  g.fillStyle = palette[1]
  g.beginPath()
  g.arc(0.43 * w, 0.35 * h, 0.14 * h, 0, 2 * Math.PI)
  g.fill()
  for (let i = 0; i < 2; i++) {
    g.fillStyle = palette[i + 2]
    g.beginPath()
    g.moveTo(0, h)
    for (let x = 0; x <= w; x++)
      g.lineTo(
        x,
        h * (0.56 + i * 0.21 + 0.1 * Math.sin((6 * x) / w + n + 4 * i) + 0.035 * Math.cos(x * 0.05 + 3 * n)),
      )
    g.lineTo(w, h)
    g.closePath()
    g.fill()
  }
  return c
}
export function postcard(opts = {}) {
  const d = createDocument(520, 280, '#f7f3e6', opts)
  const label = (name, text, x, y, size, color = '#183d41') =>
    edit(d, { op: 'text', name, text, x, y, size, font: 'ArialMT', color })
  const box = (name, x, y, width, height, color) => edit(d, { op: 'rect', name, x, y, width, height, color })
  const id = box('Photo', 222, 16, 282, 248, '#1d5960')
  box('Rule', 22, 60, 181, 2, '#183d41')
  label('Series', 'FIELD   /   NOTES', 22, 46, 14)
  label('Caption', 'A POSTCARD FROM', 22, 120, 11)
  const title = label('City', 'Coast', 19, 168, 43)
  const position = label('Position', 'NORTH ATLANTIC', 22, 195, 12)
  const accent = label('Seal', '●   FIRST EDITION', 22, 252, 12, '#c64424')
  for (const [layer, name, type, extra] of [
    [title, 'Place', 'text'],
    [position, 'Location', 'text'],
    [accent, 'Edition', 'visibility'],
    [id, 'Image', 'pixel', { method: 'fill', clip: true }],
  ]) {
    edit(d, { op: 'variable', action: 'define', type, id: layer, name, ...extra })
  }
  for (const [name, Place, Location, Image, Edition] of towns)
    edit(d, { op: 'dataSet', action: 'set', name, values: { Place, Location, Image, Edition } })
  return d
}
export async function fixture(dir) {
  mkdirSync(dir, { recursive: true })
  const save = (name, b) => writeFileSync(dir + '/' + name, b)
  const inputs = new Map(towns.map((r, i) => [r[3], landscape(i)]))
  for (const [name, c] of inputs) save(name, c.toBuffer('image/png'))
  const d = postcard(),
    bytes = saveDocument(d)
  const result = verifySaved(d, bytes)
  save('variables.psd', bytes)
  save('variables.tsv', variableTable(result.variables, { delimiter: '\t', names: true }))
  const material = dataMaterials(result, inputs, (c) => c)
  const { archive } = await variableBatch(
    result,
    { format: 'psb' },
    { material, encode: (c, f) => c.toBuffer('image/' + f) },
  )
  save('variables-psb.zip', archive)
  const copy = openDocument(bytes)
  edit(copy, { op: 'dataSet', action: 'apply', name: 'Nara' }, { variableAssets: inputs })
  const edited = saveDocument(copy)
  verifySaved(copy, edited)
  save('variables-all.psd', edited)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await fixture(process.argv[2] || 'output/playwright')
